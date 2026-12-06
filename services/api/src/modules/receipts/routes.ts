import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db';
import { assertPlantAccess, assertWarehouseAccess } from '../../lib/authz';
import { asyncHandler } from '../../lib/asyncHandler';
import { audit } from '../../lib/audit';
import { notFound } from '../../lib/errors';
import { buildMeta, sendData } from '../../lib/http';
import { paginationArgs, paginationSchema } from '../../lib/pagination';
import { Permissions } from '../../lib/permissions';
import { validate, validatedBody, validatedParams, validatedQuery } from '../../middleware/validate';
import { requirePermission } from '../../middleware/rbac';
import { postGoodsReceipt } from './service';

const lineSchema = z.object({
  purchaseOrderLineId: z.string().uuid(),
  quantity: z.number().positive(),
  acceptedQty: z.number().min(0),
  rejectedQty: z.number().min(0).default(0),
  lotNumber: z.string().trim().min(1).max(80).optional(),
  expiryAt: z.string().datetime().optional(),
});

const createSchema = z.object({
  purchaseOrderId: z.string().uuid(),
  binId: z.string().uuid(),
  idempotencyKey: z.string().trim().min(8).max(160),
  notes: z.string().trim().max(2000).optional(),
  lines: z.array(lineSchema).min(1).max(200),
});

const listSchema = paginationSchema.extend({
  purchaseOrderId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
});

export const receiptsRouter = Router();

receiptsRouter.get(
  '/',
  requirePermission(Permissions.ReceiptRead),
  validate({ query: listSchema }),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<z.infer<typeof listSchema>>(req);
    const where = {
      ...(query.purchaseOrderId ? { purchaseOrderId: query.purchaseOrderId } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(req.auth!.role === 'SUPPLIER'
        ? { purchaseOrder: { supplierId: req.auth!.supplierId ?? '__none__' } }
        : {}),
      ...(req.auth!.role !== 'SUPER_ADMIN' && req.auth!.plantId && req.auth!.role !== 'SUPPLIER'
        ? { warehouse: { plantId: req.auth!.plantId } }
        : {}),
      ...(query.search
        ? { receiptNumber: { contains: query.search, mode: 'insensitive' as const } }
        : {}),
    };
    const [receipts, total] = await Promise.all([
      prisma.goodsReceipt.findMany({
        where,
        ...paginationArgs(query),
        orderBy: { receivedAt: 'desc' },
        include: {
          purchaseOrder: { include: { supplier: true } },
          warehouse: { select: { id: true, code: true, name: true } },
          bin: { select: { id: true, code: true } },
          lines: { include: { item: true, batch: true } },
        },
      }),
      prisma.goodsReceipt.count({ where }),
    ]);
    sendData(res, receipts, { meta: buildMeta(query.page, query.pageSize, total) });
  }),
);

receiptsRouter.post(
  '/',
  requirePermission(Permissions.ReceiptWrite),
  validate({ body: createSchema }),
  asyncHandler(async (req, res) => {
    const input = validatedBody<z.infer<typeof createSchema>>(req);
    const { receipt, replayed } = await postGoodsReceipt(input, req);
    if (!replayed) {
      await audit(prisma, req, {
        action: 'goods_receipt.posted',
        entityType: 'GoodsReceipt',
        entityId: receipt.id,
        warehouseId: receipt.warehouseId,
        after: { receiptNumber: receipt.receiptNumber, lines: receipt.lines.length },
      });
    }
    sendData(res, receipt, {
      status: replayed ? 200 : 201,
      headers: { 'Idempotent-Replay': replayed ? 'true' : 'false' },
    });
  }),
);

receiptsRouter.get(
  '/:id',
  requirePermission(Permissions.ReceiptRead),
  validate({ params: z.object({ id: z.string().uuid() }) }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<{ id: string }>(req);
    const receipt = await prisma.goodsReceipt.findUnique({
      where: { id },
      include: {
        purchaseOrder: { include: { supplier: true, plant: true } },
        warehouse: true,
        bin: true,
        lines: { include: { item: true, batch: { include: { inspections: true } } } },
      },
    });
    if (!receipt) throw notFound('Goods receipt');
    if (req.auth!.role === 'SUPPLIER') {
      if (receipt.purchaseOrder.supplierId !== req.auth!.supplierId) throw notFound('Goods receipt');
    } else {
      assertPlantAccess(req.auth!, receipt.purchaseOrder.plantId);
      assertWarehouseAccess(req.auth!, receipt.warehouse);
    }
    sendData(res, receipt);
  }),
);
