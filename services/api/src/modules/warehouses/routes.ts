import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db';
import { assertPlantAccess, assertWarehouseAccess } from '../../lib/authz';
import { asyncHandler } from '../../lib/asyncHandler';
import { audit } from '../../lib/audit';
import { notFound } from '../../lib/errors';
import { sendData } from '../../lib/http';
import { Permissions } from '../../lib/permissions';
import { validate, validatedBody, validatedParams } from '../../middleware/validate';
import { requirePermission } from '../../middleware/rbac';

const warehouseSchema = z.object({
  plantId: z.string().uuid(),
  code: z.string().trim().min(2).max(30),
  name: z.string().trim().min(2).max(120),
  type: z.enum(['RAW', 'COMPONENT', 'FINISHED', 'QUARANTINE', 'DISPATCH']).default('RAW'),
});

const binSchema = z.object({
  code: z.string().trim().min(1).max(30),
  zone: z.string().trim().max(40).optional(),
});

export const warehousesRouter = Router();

warehousesRouter.get(
  '/',
  requirePermission(Permissions.WarehouseRead),
  asyncHandler(async (req, res) => {
    const where =
      req.auth!.role === 'SUPER_ADMIN'
        ? {}
        : {
            ...(req.auth!.plantId ? { plantId: req.auth!.plantId } : { id: '__none__' }),
            ...(req.auth!.warehouseIds.length > 0
              ? { id: { in: req.auth!.warehouseIds } }
              : {}),
          };
    const warehouses = await prisma.warehouse.findMany({
      where,
      orderBy: [{ plantId: 'asc' }, { code: 'asc' }],
      include: {
        plant: { select: { id: true, code: true, name: true } },
        bins: { orderBy: { code: 'asc' } },
        _count: { select: { balances: true } },
      },
    });
    sendData(res, warehouses);
  }),
);

warehousesRouter.post(
  '/',
  requirePermission(Permissions.WarehouseWrite),
  validate({ body: warehouseSchema }),
  asyncHandler(async (req, res) => {
    const input = validatedBody<z.infer<typeof warehouseSchema>>(req);
    assertPlantAccess(req.auth!, input.plantId);
    const warehouse = await prisma.warehouse.create({ data: input });
    await audit(prisma, req, {
      action: 'warehouse.created',
      entityType: 'Warehouse',
      entityId: warehouse.id,
      plantId: warehouse.plantId,
      warehouseId: warehouse.id,
      after: warehouse,
    });
    sendData(res, warehouse, { status: 201 });
  }),
);

warehousesRouter.get(
  '/:id',
  requirePermission(Permissions.WarehouseRead),
  validate({ params: z.object({ id: z.string().uuid() }) }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<{ id: string }>(req);
    const warehouse = await prisma.warehouse.findUnique({
      where: { id },
      include: {
        plant: true,
        bins: { orderBy: { code: 'asc' } },
        balances: {
          where: { onHandQuantity: { gt: 0 } },
          include: { item: true, batch: true, bin: true },
          orderBy: { updatedAt: 'desc' },
          take: 200,
        },
      },
    });
    if (!warehouse) throw notFound('Warehouse');
    assertWarehouseAccess(req.auth!, warehouse);
    sendData(res, warehouse);
  }),
);

warehousesRouter.post(
  '/:id/bins',
  requirePermission(Permissions.WarehouseWrite),
  validate({ params: z.object({ id: z.string().uuid() }), body: binSchema }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<{ id: string }>(req);
    const warehouse = await prisma.warehouse.findUnique({ where: { id } });
    if (!warehouse) throw notFound('Warehouse');
    assertWarehouseAccess(req.auth!, warehouse);
    const bin = await prisma.bin.create({
      data: { warehouseId: id, ...validatedBody<z.infer<typeof binSchema>>(req) },
    });
    await audit(prisma, req, {
      action: 'bin.created',
      entityType: 'Bin',
      entityId: bin.id,
      plantId: warehouse.plantId,
      warehouseId: warehouse.id,
      after: bin,
    });
    sendData(res, bin, { status: 201 });
  }),
);
