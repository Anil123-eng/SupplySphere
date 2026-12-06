import { Router } from 'express';
import { Decimal } from '@prisma/client/runtime/library';
import { z } from 'zod';
import { config } from '../../config';
import { prisma } from '../../db';
import { asyncHandler } from '../../lib/asyncHandler';
import { badRequest } from '../../lib/errors';
import { sendData } from '../../lib/http';
import { Permissions } from '../../lib/permissions';
import { validate, validatedBody, validatedQuery } from '../../middleware/validate';
import { requirePermission } from '../../middleware/rbac';

const mrpRequestSchema = z.object({
  horizonDays: z.number().int().min(1).max(365).default(30),
  items: z.array(
    z.object({
      itemId: z.string(),
      sku: z.string(),
      onHand: z.number(),
      reorderPoint: z.number(),
      safetyStock: z.number(),
      leadTimeDays: z.number().int(),
      unitCost: z.number(),
    }),
  ),
  demands: z.array(
    z.object({
      itemId: z.string(),
      quantity: z.number().positive(),
      dueInDays: z.number().int().min(0),
    }),
  ),
  openSupply: z.array(
    z.object({
      itemId: z.string(),
      quantity: z.number().positive(),
      expectedInDays: z.number().int().min(0),
    }),
  ),
  boms: z.array(
    z.object({
      parentItemId: z.string(),
      outputQty: z.number().positive(),
      components: z.array(
        z.object({
          itemId: z.string(),
          quantity: z.number().positive(),
          scrapPercent: z.number().min(0).max(99),
        }),
      ),
    }),
  ),
  capacity: z
    .array(
      z.object({
        weekStart: z.string(),
        availableHours: z.number().nonnegative(),
        requiredHours: z.number().nonnegative(),
      }),
    )
    .default([]),
});

const snapshotQuery = z.object({
  horizonDays: z.coerce.number().int().min(1).max(365).default(30),
  plantId: z.string().uuid().optional(),
});

async function postPlanning(payload: unknown) {
  const response = await fetch(`${config.planningServiceUrl}/api/v1/mrp/run`, {
    method: 'POST',
    signal: AbortSignal.timeout(20_000),
    headers: {
      'content-type': 'application/json',
      'x-service-token': config.pythonServiceToken,
    },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  if (!response.ok) {
    throw badRequest(`Planning service rejected the request (${response.status})`, text.slice(0, 1000));
  }
  return JSON.parse(text);
}

export const planningRouter = Router();

planningRouter.post(
  '/mrp',
  requirePermission(Permissions.PlanningRun),
  validate({ body: mrpRequestSchema }),
  asyncHandler(async (req, res) => {
    const result = await postPlanning(validatedBody(req));
    sendData(res, result);
  }),
);

planningRouter.get(
  '/snapshot',
  requirePermission(Permissions.PlanningRun),
  validate({ query: snapshotQuery }),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<z.infer<typeof snapshotQuery>>(req);
    const plantId = query.plantId ?? req.auth!.plantId ?? undefined;
    const items = await prisma.item.findMany({
      where: { isActive: true },
      include: {
        balances: plantId ? { where: { warehouse: { plantId } } } : true,
        boms: { where: { status: 'APPROVED' }, include: { lines: true }, take: 1 },
      },
    });
    const openPos = await prisma.purchaseOrder.findMany({
      where: {
        ...(plantId ? { plantId } : {}),
        status: { in: ['APPROVED', 'PARTIALLY_RECEIVED'] },
      },
      include: { lines: true },
    });
    const workOrders = await prisma.workOrder.findMany({
      where: {
        ...(plantId ? { plantId } : {}),
        status: { in: ['DRAFT', 'RESERVED', 'RELEASED', 'IN_PROGRESS'] },
      },
      include: { bom: { include: { lines: true } }, item: true },
    });

    const payload = {
      horizonDays: query.horizonDays,
      items: items.map((item) => {
        const onHand = item.balances.reduce(
          (sum, balance) => sum.plus(balance.onHandQuantity),
          new Decimal(0),
        );
        return {
          itemId: item.id,
          sku: item.sku,
          onHand: Number(onHand),
          reorderPoint: Number(item.reorderPoint),
          safetyStock: Number(item.safetyStock),
          leadTimeDays: item.leadTimeDays,
          unitCost: Number(item.standardCost),
        };
      }),
      demands: workOrders.flatMap((order) => {
        const factor = new Decimal(order.quantityPlanned).div(order.bom.outputQty);
        return order.bom.lines.map((line) => ({
          itemId: line.componentItemId,
          quantity: Number(
            new Decimal(line.quantity).mul(factor).mul(new Decimal(1).plus(new Decimal(line.scrapPercent).div(100))),
          ),
          dueInDays: order.dueDate
            ? Math.max(0, Math.ceil((order.dueDate.getTime() - Date.now()) / 86_400_000))
            : 7,
        }));
      }),
      openSupply: openPos.flatMap((po) =>
        po.lines.map((line) => ({
          itemId: line.itemId,
          quantity: Math.max(0, Number(new Decimal(line.quantity).minus(line.receivedQty))),
          expectedInDays: po.expectedDate
            ? Math.max(0, Math.ceil((po.expectedDate.getTime() - Date.now()) / 86_400_000))
            : 7,
        })),
      ),
      boms: items
        .filter((item) => item.boms[0])
        .map((item) => ({
          parentItemId: item.id,
          outputQty: Number(item.boms[0]!.outputQty),
          components: item.boms[0]!.lines.map((line) => ({
            itemId: line.componentItemId,
            quantity: Number(line.quantity),
            scrapPercent: Number(line.scrapPercent),
          })),
        })),
      capacity: [],
    };
    const result = await postPlanning(payload);
    sendData(res, { input: payload, result });
  }),
);
