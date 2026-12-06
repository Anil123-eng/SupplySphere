import { Router } from 'express';
import { Decimal } from '@prisma/client/runtime/library';
import { z } from 'zod';
import { prisma } from '../../db';
import { purchaseOrderTransitions } from '../../domain/stateMachines';
import { assertPlantAccess, assertSupplierScope, assertWarehouseAccess } from '../../lib/authz';
import { asyncHandler } from '../../lib/asyncHandler';
import { audit } from '../../lib/audit';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { buildMeta, sendData } from '../../lib/http';
import { documentNumber } from '../../lib/ids';
import { paginationArgs, paginationSchema, safeSort } from '../../lib/pagination';
import { Permissions } from '../../lib/permissions';
import { validate, validatedBody, validatedParams, validatedQuery } from '../../middleware/validate';
import { requirePermission } from '../../middleware/rbac';

const poLineSchema = z.object({
  itemId: z.string().uuid(),
  quantity: z.number().positive(),
  uom: z.string().trim().min(1).max(12),
  unitCost: z.number().min(0),
});

const createSchema = z.object({
  supplierId: z.string().uuid(),
  plantId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  expectedDate: z.string().datetime().optional(),
  currency: z.string().length(3).default('USD'),
  notes: z.string().trim().max(2000).optional(),
  lines: z.array(poLineSchema).min(1).max(200),
});

const listSchema = paginationSchema.extend({
  status: z
    .enum(['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED', 'REJECTED'])
    .optional(),
  supplierId: z.string().uuid().optional(),
  plantId: z.string().uuid().optional(),
});

const idParams = z.object({ id: z.string().uuid() });

export const procurementRouter = Router();

procurementRouter.get(
  '/',
  requirePermission(Permissions.PoRead),
  validate({ query: listSchema }),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<z.infer<typeof listSchema>>(req);
    const where = {
      ...(req.auth!.role === 'SUPPLIER' ? { supplierId: req.auth!.supplierId ?? '__none__' } : {}),
      ...(req.auth!.role !== 'SUPER_ADMIN' && req.auth!.plantId && req.auth!.role !== 'SUPPLIER'
        ? { plantId: req.auth!.plantId }
        : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(query.plantId ? { plantId: query.plantId } : {}),
      ...(query.search
        ? {
            OR: [
              { number: { contains: query.search, mode: 'insensitive' as const } },
              { supplier: { name: { contains: query.search, mode: 'insensitive' as const } } },
            ],
          }
        : {}),
    };
    const orderBy = safeSort(
      query,
      { number: 'number', subtotal: 'subtotal', expectedDate: 'expectedDate', createdAt: 'createdAt' },
      'createdAt',
    );
    const [orders, total] = await Promise.all([
      prisma.purchaseOrder.findMany({
        where,
        ...paginationArgs(query),
        orderBy,
        include: {
          supplier: { select: { id: true, code: true, name: true } },
          plant: { select: { id: true, code: true, name: true } },
          warehouse: { select: { id: true, code: true, name: true } },
          _count: { select: { lines: true, receipts: true } },
        },
      }),
      prisma.purchaseOrder.count({ where }),
    ]);
    sendData(res, orders, { meta: buildMeta(query.page, query.pageSize, total) });
  }),
);

procurementRouter.post(
  '/',
  requirePermission(Permissions.PoWrite),
  validate({ body: createSchema }),
  asyncHandler(async (req, res) => {
    const input = validatedBody<z.infer<typeof createSchema>>(req);
    assertPlantAccess(req.auth!, input.plantId);
    const [warehouse, supplier] = await Promise.all([
      prisma.warehouse.findUnique({ where: { id: input.warehouseId } }),
      prisma.supplier.findUnique({ where: { id: input.supplierId } }),
    ]);
    if (!warehouse) throw notFound('Warehouse');
    if (!supplier) throw notFound('Supplier');
    if (warehouse.plantId !== input.plantId) throw badRequest('Warehouse does not belong to the plant');
    assertWarehouseAccess(req.auth!, warehouse);
    if (supplier.status !== 'ACTIVE') throw badRequest('Supplier is not active');
    const uniqueItems = new Set(input.lines.map((line) => line.itemId));
    if (uniqueItems.size !== input.lines.length) throw badRequest('Duplicate items in purchase order');

    const items = await prisma.item.findMany({
      where: { id: { in: input.lines.map((line) => line.itemId) }, isActive: true },
    });
    if (items.length !== uniqueItems.size) throw badRequest('One or more items are invalid or inactive');
    const itemMap = new Map(items.map((item) => [item.id, item]));
    for (const line of input.lines) {
      const item = itemMap.get(line.itemId)!;
      if (line.uom !== item.baseUom) {
        throw badRequest(
          `Purchase line UoM ${line.uom} must match base UoM ${item.baseUom} for ${item.sku}; record a UoM conversion first`,
        );
      }
    }

    const lines = input.lines.map((line) => {
      const lineTotal = new Decimal(line.quantity).mul(line.unitCost).toDecimalPlaces(2);
      return { ...line, lineTotal };
    });
    const subtotal = lines.reduce((sum, line) => sum.plus(line.lineTotal), new Decimal(0));

    const order = await prisma.purchaseOrder.create({
      data: {
        number: documentNumber('PO'),
        supplierId: input.supplierId,
        plantId: input.plantId,
        warehouseId: input.warehouseId,
        expectedDate: input.expectedDate ? new Date(input.expectedDate) : null,
        currency: input.currency.toUpperCase(),
        notes: input.notes,
        subtotal,
        requestedById: req.auth!.userId,
        lines: {
          create: lines.map((line) => ({
            itemId: line.itemId,
            quantity: new Decimal(line.quantity),
            uom: line.uom,
            unitCost: new Decimal(line.unitCost),
            lineTotal: line.lineTotal,
          })),
        },
      },
      include: { lines: { include: { item: true } }, supplier: true },
    });
    await audit(prisma, req, {
      action: 'purchase_order.created',
      entityType: 'PurchaseOrder',
      entityId: order.id,
      plantId: order.plantId,
      warehouseId: order.warehouseId,
      after: order,
    });
    sendData(res, order, { status: 201 });
  }),
);

procurementRouter.get(
  '/:id',
  requirePermission(Permissions.PoRead),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<z.infer<typeof idParams>>(req);
    const order = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        supplier: true,
        plant: true,
        warehouse: true,
        lines: { include: { item: true } },
        receipts: {
          orderBy: { receivedAt: 'desc' },
          include: { lines: { include: { item: true, batch: true } }, warehouse: true, bin: true },
        },
      },
    });
    if (!order) throw notFound('Purchase order');
    assertSupplierScope(req.auth!, order.supplierId);
    if (req.auth!.role !== 'SUPER_ADMIN' && req.auth!.role !== 'SUPPLIER') {
      assertPlantAccess(req.auth!, order.plantId);
    }
    sendData(res, order);
  }),
);

procurementRouter.post(
  '/:id/submit',
  requirePermission(Permissions.PoSubmit),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<z.infer<typeof idParams>>(req);
    const order = await prisma.purchaseOrder.findUnique({ where: { id } });
    if (!order) throw notFound('Purchase order');
    assertPlantAccess(req.auth!, order.plantId);
    if (order.status !== 'DRAFT') throw conflict(`Only draft orders can be submitted (current: ${order.status})`);
    const updated = await prisma.purchaseOrder.update({
      where: { id },
      data: { status: 'PENDING_APPROVAL' },
    });
    await audit(prisma, req, {
      action: 'purchase_order.submitted',
      entityType: 'PurchaseOrder',
      entityId: id,
      plantId: order.plantId,
      before: { status: order.status },
      after: { status: updated.status },
    });
    sendData(res, updated);
  }),
);

procurementRouter.post(
  '/:id/approve',
  requirePermission(Permissions.PoApprove),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<z.infer<typeof idParams>>(req);
    const order = await prisma.purchaseOrder.findUnique({ where: { id } });
    if (!order) throw notFound('Purchase order');
    assertPlantAccess(req.auth!, order.plantId);
    if (order.status !== 'PENDING_APPROVAL') {
      throw conflict(`Only pending orders can be approved (current: ${order.status})`);
    }
    if (req.auth!.role !== 'SUPER_ADMIN') {
      const limits = await prisma.approvalLimit.findMany({
        where: {
          role: req.auth!.role,
          OR: [{ plantId: null }, { plantId: order.plantId }],
          currency: order.currency,
        },
      });
      const limit = limits.find((entry) => entry.plantId === order.plantId) ?? limits[0];
      if (!limit) throw forbidden('No approval limit is configured for your role');
      if (new Decimal(order.subtotal).gt(limit.maxAmount)) {
        throw forbidden(
          `Order total ${order.subtotal} ${order.currency} exceeds approval limit ${limit.maxAmount} ${limit.currency}`,
        );
      }
    }
    const updated = await prisma.purchaseOrder.update({
      where: { id },
      data: { status: 'APPROVED', approvedById: req.auth!.userId, approvedAt: new Date() },
    });
    await audit(prisma, req, {
      action: 'purchase_order.approved',
      entityType: 'PurchaseOrder',
      entityId: id,
      plantId: order.plantId,
      before: { status: order.status },
      after: { status: updated.status, approvedById: updated.approvedById },
    });
    sendData(res, updated);
  }),
);

procurementRouter.post(
  '/:id/reject',
  requirePermission(Permissions.PoApprove),
  validate({
    params: idParams,
    body: z.object({ reason: z.string().trim().min(3).max(1000) }),
  }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<z.infer<typeof idParams>>(req);
    const { reason } = validatedBody<{ reason: string }>(req);
    const order = await prisma.purchaseOrder.findUnique({ where: { id } });
    if (!order) throw notFound('Purchase order');
    assertPlantAccess(req.auth!, order.plantId);
    if (order.status !== 'PENDING_APPROVAL') throw conflict('Order is not pending approval');
    const updated = await prisma.purchaseOrder.update({
      where: { id },
      data: { status: 'REJECTED', rejectionReason: reason },
    });
    await audit(prisma, req, {
      action: 'purchase_order.rejected',
      entityType: 'PurchaseOrder',
      entityId: id,
      plantId: order.plantId,
      after: { status: updated.status, reason },
    });
    sendData(res, updated);
  }),
);

procurementRouter.post(
  '/:id/cancel',
  requirePermission(Permissions.PoCancel),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<z.infer<typeof idParams>>(req);
    const order = await prisma.purchaseOrder.findUnique({ where: { id } });
    if (!order) throw notFound('Purchase order');
    assertPlantAccess(req.auth!, order.plantId);
    if (!(purchaseOrderTransitions[order.status] as readonly string[]).includes('CANCELLED')) {
      throw conflict(`Order cannot be cancelled from status ${order.status}`);
    }
    const updated = await prisma.purchaseOrder.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });
    await audit(prisma, req, {
      action: 'purchase_order.cancelled',
      entityType: 'PurchaseOrder',
      entityId: id,
      plantId: order.plantId,
      before: { status: order.status },
      after: { status: updated.status },
    });
    sendData(res, updated);
  }),
);
