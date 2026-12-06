import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { z } from 'zod';
import { prisma } from '../../db';
import { assertPlantAccess, assertWarehouseAccess } from '../../lib/authz';
import { asyncHandler } from '../../lib/asyncHandler';
import { audit } from '../../lib/audit';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { buildMeta, sendData } from '../../lib/http';
import { documentNumber } from '../../lib/ids';
import { paginationArgs, paginationSchema } from '../../lib/pagination';
import { Permissions } from '../../lib/permissions';
import { validate, validatedBody, validatedParams, validatedQuery } from '../../middleware/validate';
import { requirePermission } from '../../middleware/rbac';
import { moveStock } from '../inventory/service';

const lineSchema = z.object({
  itemId: z.string().uuid(),
  batchId: z.string().uuid(),
  quantity: z.number().positive(),
  uom: z.string().trim().min(1).max(12),
});

const createSchema = z.object({
  plantId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  workOrderId: z.string().uuid().optional(),
  idempotencyKey: z.string().trim().min(8).max(160).optional(),
  carrier: z.string().trim().max(120).optional(),
  lines: z.array(lineSchema).min(1).max(200),
});

const listSchema = paginationSchema.extend({
  status: z.enum(['DRAFT', 'PICKED', 'READY', 'DISPATCHED', 'CANCELLED']).optional(),
  warehouseId: z.string().uuid().optional(),
  workOrderId: z.string().uuid().optional(),
});

const idParams = z.object({ id: z.string().uuid() });

export const dispatchRouter = Router();

dispatchRouter.get(
  '/',
  requirePermission(Permissions.DispatchRead),
  validate({ query: listSchema }),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<z.infer<typeof listSchema>>(req);
    const where = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(query.workOrderId ? { workOrderId: query.workOrderId } : {}),
      ...(req.auth!.role !== 'SUPER_ADMIN' && req.auth!.role !== 'SUPPLIER' && req.auth!.plantId
        ? { plantId: req.auth!.plantId }
        : {}),
      ...(query.search
        ? {
            OR: [
              { dispatchNumber: { contains: query.search, mode: 'insensitive' as const } },
              { trackingNumber: { contains: query.search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const [dispatches, total] = await Promise.all([
      prisma.dispatch.findMany({
        where,
        ...paginationArgs(query),
        orderBy: { createdAt: 'desc' },
        include: {
          plant: { select: { id: true, code: true, name: true } },
          warehouse: { select: { id: true, code: true, name: true } },
          workOrder: { select: { id: true, number: true } },
          lines: { include: { item: true, batch: true } },
        },
      }),
      prisma.dispatch.count({ where }),
    ]);
    sendData(res, dispatches, { meta: buildMeta(query.page, query.pageSize, total) });
  }),
);

dispatchRouter.post(
  '/',
  requirePermission(Permissions.DispatchWrite),
  validate({ body: createSchema }),
  asyncHandler(async (req, res) => {
    const input = validatedBody<z.infer<typeof createSchema>>(req);
    assertPlantAccess(req.auth!, input.plantId);
    const warehouse = await prisma.warehouse.findUnique({ where: { id: input.warehouseId } });
    if (!warehouse) throw notFound('Warehouse');
    if (warehouse.plantId !== input.plantId) throw badRequest('Warehouse does not belong to plant');
    assertWarehouseAccess(req.auth!, warehouse);

    if (input.idempotencyKey) {
      const existing = await prisma.dispatch.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
        include: { lines: { include: { item: true, batch: true } } },
      });
      if (existing) {
        sendData(res, existing, { headers: { 'Idempotent-Replay': 'true' } });
        return;
      }
    }

    const workOrder = input.workOrderId
      ? await prisma.workOrder.findUnique({ where: { id: input.workOrderId } })
      : null;
    if (input.workOrderId && !workOrder) throw notFound('Work order');
    if (workOrder && workOrder.status !== 'DISPATCH_READY') {
      throw conflict(`Work order is not dispatch-ready (current: ${workOrder.status})`);
    }
    if (workOrder && workOrder.warehouseId !== input.warehouseId) {
      throw badRequest('Dispatch warehouse does not match work order warehouse');
    }

    for (const line of input.lines) {
      const batch = await prisma.batch.findUnique({ where: { id: line.batchId } });
      if (!batch || batch.itemId !== line.itemId) throw badRequest('Batch does not match dispatch item');
      if (batch.status !== 'AVAILABLE') throw conflict(`Batch ${batch.batchNumber} is not available (${batch.status})`);
      const balances = await prisma.inventoryBalance.findMany({
        where: { batchId: line.batchId, warehouseId: input.warehouseId },
      });
      const available = balances.reduce(
        (sum, balance) => sum.plus(new Decimal(balance.onHandQuantity).minus(balance.reservedQuantity)),
        new Decimal(0),
      );
      if (available.lt(line.quantity)) {
        throw conflict(`Insufficient available stock for batch ${batch.batchNumber}`);
      }
    }

    const dispatch = await prisma.dispatch.create({
      data: {
        dispatchNumber: documentNumber('DSP'),
        plantId: input.plantId,
        warehouseId: input.warehouseId,
        workOrderId: input.workOrderId,
        idempotencyKey: input.idempotencyKey,
        carrier: input.carrier,
        status: 'DRAFT',
        createdById: req.auth!.userId,
        lines: {
          create: input.lines.map((line) => ({
            itemId: line.itemId,
            batchId: line.batchId,
            quantity: new Decimal(line.quantity),
            uom: line.uom,
          })),
        },
      },
      include: {
        lines: { include: { item: true, batch: true } },
        workOrder: true,
        warehouse: true,
      },
    });
    await audit(prisma, req, {
      action: 'dispatch.created',
      entityType: 'Dispatch',
      entityId: dispatch.id,
      plantId: dispatch.plantId,
      warehouseId: dispatch.warehouseId,
      after: dispatch,
    });
    sendData(res, dispatch, { status: 201 });
  }),
);

dispatchRouter.get(
  '/:id',
  requirePermission(Permissions.DispatchRead),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<z.infer<typeof idParams>>(req);
    const dispatch = await prisma.dispatch.findUnique({
      where: { id },
      include: {
        plant: true,
        warehouse: true,
        workOrder: true,
        lines: { include: { item: true, batch: true } },
      },
    });
    if (!dispatch) throw notFound('Dispatch');
    assertPlantAccess(req.auth!, dispatch.plantId);
    sendData(res, dispatch);
  }),
);

dispatchRouter.post(
  '/:id/ready',
  requirePermission(Permissions.DispatchWrite),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<z.infer<typeof idParams>>(req);
    const dispatch = await prisma.dispatch.findUnique({ where: { id } });
    if (!dispatch) throw notFound('Dispatch');
    assertPlantAccess(req.auth!, dispatch.plantId);
    if (dispatch.status !== 'DRAFT') throw conflict(`Dispatch is not draft (current: ${dispatch.status})`);
    const updated = await prisma.dispatch.update({ where: { id }, data: { status: 'READY' } });
    await audit(prisma, req, {
      action: 'dispatch.ready',
      entityType: 'Dispatch',
      entityId: id,
      plantId: dispatch.plantId,
      warehouseId: dispatch.warehouseId,
      after: { status: updated.status },
    });
    sendData(res, updated);
  }),
);

dispatchRouter.post(
  '/:id/ship',
  requirePermission(Permissions.DispatchShip),
  validate({
    params: idParams,
    body: z.object({
      carrier: z.string().trim().min(1).max(120),
      trackingNumber: z.string().trim().max(160).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<z.infer<typeof idParams>>(req);
    const input = validatedBody<{ carrier: string; trackingNumber?: string }>(req);
    const result = await prisma.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "Dispatch" WHERE id = ${id}::uuid FOR UPDATE
        `;
        if (!rows[0]) throw notFound('Dispatch');
        const dispatch = await tx.dispatch.findUnique({
          where: { id },
          include: { lines: { include: { item: true, batch: true } } },
        });
        if (!dispatch) throw notFound('Dispatch');
        assertPlantAccess(req.auth!, dispatch.plantId);
        if (dispatch.status === 'DISPATCHED') {
          return { dispatch, replayed: true };
        }
        if (dispatch.status !== 'READY') {
          throw conflict(`Dispatch must be READY before shipping (current: ${dispatch.status})`);
        }
        for (const line of dispatch.lines) {
          if (line.batch.status !== 'AVAILABLE') {
            throw conflict(`Batch ${line.batch.batchNumber} is not available`);
          }
          const balance = await tx.inventoryBalance.findFirst({
            where: { batchId: line.batchId, warehouseId: dispatch.warehouseId },
          });
          if (!balance) throw conflict(`No inventory balance for batch ${line.batch.batchNumber}`);
          await moveStock(tx, {
            balanceId: balance.id,
            delta: new Decimal(line.quantity).negated(),
            referenceType: 'DISPATCH',
            referenceId: dispatch.id,
            reason: `Dispatch ${dispatch.dispatchNumber}`,
            actorId: req.auth!.userId,
            requestId: req.requestId,
          });
          const remaining = await tx.inventoryBalance.aggregate({
            where: { batchId: line.batchId },
            _sum: { onHandQuantity: true },
          });
          if (new Decimal(remaining._sum.onHandQuantity ?? 0).lte(0)) {
            await tx.batch.update({ where: { id: line.batchId }, data: { status: 'CONSUMED' } });
          }
        }
        const updated = await tx.dispatch.update({
          where: { id },
          data: {
            status: 'DISPATCHED',
            carrier: input.carrier,
            trackingNumber: input.trackingNumber,
            dispatchedAt: new Date(),
          },
          include: { lines: { include: { item: true, batch: true } } },
        });
        if (dispatch.workOrderId) {
          await tx.workOrder.update({
            where: { id: dispatch.workOrderId },
            data: { status: 'COMPLETED' },
          });
        }
        return { dispatch: updated, replayed: false };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15_000 },
    );
    await audit(prisma, req, {
      action: result.replayed ? 'dispatch.ship_replayed' : 'dispatch.shipped',
      entityType: 'Dispatch',
      entityId: id,
      plantId: result.dispatch.plantId,
      warehouseId: result.dispatch.warehouseId,
      after: { status: result.dispatch.status, trackingNumber: result.dispatch.trackingNumber },
    });
    sendData(res, result.dispatch, { headers: { 'Idempotent-Replay': result.replayed ? 'true' : 'false' } });
  }),
);
