import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { z } from 'zod';
import { prisma } from '../../db';
import { assertWarehouseAccess } from '../../lib/authz';
import { asyncHandler } from '../../lib/asyncHandler';
import { audit } from '../../lib/audit';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { buildMeta, sendData } from '../../lib/http';
import { documentNumber } from '../../lib/ids';
import { getBin } from '../../lib/lookups';
import { paginationArgs, paginationSchema, safeSort } from '../../lib/pagination';
import { Permissions } from '../../lib/permissions';
import { validate, validatedBody, validatedParams, validatedQuery } from '../../middleware/validate';
import { requirePermission } from '../../middleware/rbac';
import { adjustStock, getBatchTrace, reconcileInventory } from './service';

const balanceSchema = paginationSchema.extend({
  itemId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  binId: z.string().uuid().optional(),
  batchId: z.string().uuid().optional(),
  includeZero: z.enum(['true', 'false']).default('false'),
});

const ledgerSchema = paginationSchema.extend({
  itemId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  batchId: z.string().uuid().optional(),
  referenceType: z.string().max(50).optional(),
});

const adjustmentSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(160),
  itemId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  binId: z.string().uuid(),
  batchId: z.string().uuid(),
  quantityDelta: z.number().refine((value) => value !== 0, 'Quantity delta cannot be zero'),
  reason: z.string().trim().min(5).max(500),
});

export const inventoryRouter = Router();

inventoryRouter.get(
  '/balances',
  requirePermission(Permissions.InventoryRead),
  validate({ query: balanceSchema }),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<z.infer<typeof balanceSchema>>(req);
    const where: Prisma.InventoryBalanceWhereInput = {
      ...(query.itemId ? { itemId: query.itemId } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(query.binId ? { binId: query.binId } : {}),
      ...(query.batchId ? { batchId: query.batchId } : {}),
      ...(query.includeZero === 'false' ? { onHandQuantity: { gt: 0 } } : {}),
      ...(req.auth!.role === 'SUPPLIER'
        ? { batch: { supplierId: req.auth!.supplierId ?? '__none__' } }
        : {}),
      ...(req.auth!.role !== 'SUPER_ADMIN' && req.auth!.role !== 'SUPPLIER' && req.auth!.plantId
        ? { warehouse: { plantId: req.auth!.plantId } }
        : {}),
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
    const [balances, total] = await Promise.all([
      prisma.inventoryBalance.findMany({
        where,
        ...paginationArgs(query),
        orderBy: { updatedAt: 'desc' },
        include: { item: true, warehouse: true, bin: true, batch: true },
      }),
      prisma.inventoryBalance.count({ where }),
    ]);
    sendData(res, balances, { meta: buildMeta(query.page, query.pageSize, total) });
  }),
);

inventoryRouter.get(
  '/ledger',
  requirePermission(Permissions.InventoryRead),
  validate({ query: ledgerSchema }),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<z.infer<typeof ledgerSchema>>(req);
    const where: Prisma.StockLedgerEntryWhereInput = {
      ...(query.itemId ? { itemId: query.itemId } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(query.batchId ? { batchId: query.batchId } : {}),
      ...(query.referenceType ? { referenceType: query.referenceType as never } : {}),
      ...(req.auth!.role !== 'SUPER_ADMIN' && req.auth!.role !== 'SUPPLIER' && req.auth!.plantId
        ? { warehouse: { plantId: req.auth!.plantId } }
        : {}),
    };
    const orderBy = safeSort(
      query,
      { quantityDelta: 'quantityDelta', createdAt: 'createdAt' },
      'createdAt',
    );
    const [entries, total] = await Promise.all([
      prisma.stockLedgerEntry.findMany({
        where,
        ...paginationArgs(query),
        orderBy,
        include: { item: true, warehouse: true, batch: true },
      }),
      prisma.stockLedgerEntry.count({ where }),
    ]);
    sendData(res, entries, { meta: buildMeta(query.page, query.pageSize, total) });
  }),
);

inventoryRouter.post(
  '/adjustments',
  requirePermission(Permissions.InventoryAdjust),
  validate({ body: adjustmentSchema }),
  asyncHandler(async (req, res) => {
    const input = validatedBody<z.infer<typeof adjustmentSchema>>(req);
    const [bin, item, existing] = await Promise.all([
      getBin(input.binId),
      prisma.item.findUnique({ where: { id: input.itemId } }),
      prisma.stockAdjustment.findUnique({ where: { idempotencyKey: input.idempotencyKey } }),
    ]);
    if (existing) {
      sendData(res, existing, { headers: { 'Idempotent-Replay': 'true' } });
      return;
    }
    if (!item) throw notFound('Item');
    if (bin.warehouseId !== input.warehouseId) throw badRequest('Bin does not belong to warehouse');
    assertWarehouseAccess(req.auth!, bin.warehouse);

    const balance = await prisma.inventoryBalance.findUnique({
      where: {
        itemId_warehouseId_binId_batchId: {
          itemId: input.itemId,
          warehouseId: input.warehouseId,
          binId: input.binId,
          batchId: input.batchId,
        },
      },
    });
    if (!balance) throw notFound('Inventory balance');
    if (input.quantityDelta < 0 && new Decimal(balance.onHandQuantity).plus(input.quantityDelta).lt(0)) {
      throw conflict('Adjustment would make on-hand stock negative');
    }

    try {
      const result = await prisma.$transaction(
        async (tx) =>
          adjustStock(tx, {
            adjustmentNumber: documentNumber('ADJ'),
            idempotencyKey: input.idempotencyKey,
            itemId: input.itemId,
            warehouseId: input.warehouseId,
            binId: input.binId,
            batchId: input.batchId,
            quantityDelta: new Decimal(input.quantityDelta),
            reason: input.reason,
            actorId: req.auth!.userId,
            requestId: req.requestId,
          }),
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
      await audit(prisma, req, {
        action: 'inventory.adjusted',
        entityType: 'StockAdjustment',
        entityId: result.adjustment.id,
        plantId: bin.warehouse.plantId,
        warehouseId: input.warehouseId,
        after: result.adjustment,
      });
      sendData(res, result, {
        status: 201,
        headers: { 'Idempotent-Replay': 'false' },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const replay = await prisma.stockAdjustment.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
        });
        if (replay) {
          sendData(res, replay, { headers: { 'Idempotent-Replay': 'true' } });
          return;
        }
      }
      throw error;
    }
  }),
);

inventoryRouter.get(
  '/batches/:id/trace',
  requirePermission(Permissions.InventoryTrace),
  validate({ params: z.object({ id: z.string().uuid() }) }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<{ id: string }>(req);
    const trace = await getBatchTrace(prisma, id);
    if (req.auth!.role === 'SUPPLIER' && trace.batch.supplierId !== req.auth!.supplierId) {
      throw notFound('Batch');
    }
    sendData(res, trace);
  }),
);

inventoryRouter.get(
  '/reconcile',
  requirePermission(Permissions.AdminReconcile),
  asyncHandler(async (req, res) => {
    const result = await reconcileInventory(prisma);
    sendData(res, result, { status: result.status === 'HEALTHY' ? 200 : 409 });
  }),
);
