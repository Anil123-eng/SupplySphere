import { Router } from 'express';
import { Decimal } from '@prisma/client/runtime/library';
import { z } from 'zod';
import { prisma } from '../../db';
import { assertPlantAccess } from '../../lib/authz';
import { asyncHandler } from '../../lib/asyncHandler';
import { audit } from '../../lib/audit';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { buildMeta, sendData } from '../../lib/http';
import { paginationArgs, paginationSchema } from '../../lib/pagination';
import { Permissions } from '../../lib/permissions';
import { validate, validatedBody, validatedParams, validatedQuery } from '../../middleware/validate';
import { requirePermission } from '../../middleware/rbac';

const lineSchema = z.object({
  componentItemId: z.string().uuid(),
  quantity: z.number().positive(),
  uom: z.string().trim().min(1).max(12),
  scrapPercent: z.number().min(0).max(99.99).default(0),
});

const createSchema = z.object({
  itemId: z.string().uuid(),
  outputQty: z.number().positive().default(1),
  outputUom: z.string().trim().min(1).max(12),
  effectiveFrom: z.string().datetime().optional(),
  lines: z.array(lineSchema).min(1).max(500),
});

const listSchema = paginationSchema.extend({
  itemId: z.string().uuid().optional(),
  status: z.enum(['DRAFT', 'APPROVED', 'RETIRED']).optional(),
});

const idParams = z.object({ id: z.string().uuid() });

export const bomRouter = Router();

bomRouter.get(
  '/',
  requirePermission(Permissions.BomRead),
  validate({ query: listSchema }),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<z.infer<typeof listSchema>>(req);
    const where = {
      ...(query.itemId ? { itemId: query.itemId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? {
            item: {
              OR: [
                { sku: { contains: query.search, mode: 'insensitive' as const } },
                { name: { contains: query.search, mode: 'insensitive' as const } },
              ],
            },
          }
        : {}),
    };
    const [boms, total] = await Promise.all([
      prisma.bom.findMany({
        where,
        ...paginationArgs(query),
        orderBy: [{ itemId: 'asc' }, { version: 'desc' }],
        include: {
          item: true,
          lines: { include: { component: true } },
          _count: { select: { workOrders: true } },
        },
      }),
      prisma.bom.count({ where }),
    ]);
    sendData(res, boms, { meta: buildMeta(query.page, query.pageSize, total) });
  }),
);

bomRouter.post(
  '/',
  requirePermission(Permissions.BomWrite),
  validate({ body: createSchema }),
  asyncHandler(async (req, res) => {
    const input = validatedBody<z.infer<typeof createSchema>>(req);
    const finished = await prisma.item.findUnique({ where: { id: input.itemId } });
    if (!finished) throw notFound('Finished item');
    if (finished.type !== 'FINISHED_GOOD') throw badRequest('A BOM must produce a FINISHED_GOOD item');
    if (input.outputUom !== finished.baseUom) {
      throw badRequest(`BOM output UoM must equal item base UoM (${finished.baseUom})`);
    }
    if (new Set(input.lines.map((line) => line.componentItemId)).size !== input.lines.length) {
      throw badRequest('Duplicate component in BOM');
    }
    if (input.lines.some((line) => line.componentItemId === input.itemId)) {
      throw badRequest('A finished good cannot contain itself');
    }
    const components = await prisma.item.findMany({
      where: { id: { in: input.lines.map((line) => line.componentItemId) }, isActive: true },
    });
    if (components.length !== input.lines.length) throw badRequest('One or more components are invalid');
    const componentMap = new Map(components.map((item) => [item.id, item]));
    for (const line of input.lines) {
      const component = componentMap.get(line.componentItemId)!;
      if (line.uom !== component.baseUom) {
        throw badRequest(`Component UoM ${line.uom} must match ${component.baseUom} for ${component.sku}`);
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      const max = await tx.bom.aggregate({ where: { itemId: input.itemId }, _max: { version: true } });
      const version = (max._max.version ?? 0) + 1;
      return tx.bom.create({
        data: {
          itemId: input.itemId,
          version,
          outputQty: new Decimal(input.outputQty),
          outputUom: input.outputUom,
          effectiveFrom: input.effectiveFrom ? new Date(input.effectiveFrom) : null,
          lines: {
            create: input.lines.map((line) => ({
              componentItemId: line.componentItemId,
              quantity: new Decimal(line.quantity),
              uom: line.uom,
              scrapPercent: new Decimal(line.scrapPercent),
            })),
          },
        },
        include: { item: true, lines: { include: { component: true } } },
      });
    });
    await audit(prisma, req, {
      action: 'bom.created',
      entityType: 'Bom',
      entityId: result.id,
      after: result,
    });
    sendData(res, result, { status: 201 });
  }),
);

bomRouter.get(
  '/:id',
  requirePermission(Permissions.BomRead),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<z.infer<typeof idParams>>(req);
    const bom = await prisma.bom.findUnique({
      where: { id },
      include: {
        item: true,
        lines: { include: { component: true } },
        workOrders: { select: { id: true, number: true, status: true, quantityPlanned: true } },
      },
    });
    if (!bom) throw notFound('BOM');
    sendData(res, bom);
  }),
);

bomRouter.post(
  '/:id/approve',
  requirePermission(Permissions.BomApprove),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<z.infer<typeof idParams>>(req);
    const bom = await prisma.bom.findUnique({
      where: { id },
      include: { lines: { include: { component: true } }, item: true },
    });
    if (!bom) throw notFound('BOM');
    if (bom.status !== 'DRAFT') throw conflict(`Only draft BOMs can be approved (current: ${bom.status})`);
    if (bom.lines.length === 0) throw conflict('A BOM must contain at least one component');
    for (const line of bom.lines) {
      if (!line.component.isActive) throw conflict(`Component ${line.component.sku} is inactive`);
      if (new Decimal(line.quantity).lte(0)) throw conflict(`Invalid quantity for ${line.component.sku}`);
      if (line.uom !== line.component.baseUom) throw conflict(`UoM mismatch for ${line.component.sku}`);
    }

    const approved = await prisma.$transaction(async (tx) => {
      await tx.bom.updateMany({
        where: { itemId: bom.itemId, status: 'APPROVED', id: { not: id } },
        data: { status: 'RETIRED' },
      });
      return tx.bom.update({
        where: { id },
        data: { status: 'APPROVED', approvedById: req.auth!.userId, approvedAt: new Date() },
        include: { item: true, lines: { include: { component: true } } },
      });
    });
    await audit(prisma, req, {
      action: 'bom.approved',
      entityType: 'Bom',
      entityId: id,
      after: { status: approved.status, approvedById: approved.approvedById, version: approved.version },
    });
    sendData(res, approved);
  }),
);
