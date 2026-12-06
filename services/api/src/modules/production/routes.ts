import { Router } from 'express';
import { Decimal } from '@prisma/client/runtime/library';
import { z } from 'zod';
import { prisma } from '../../db';
import { assertPlantAccess, assertWarehouseAccess } from '../../lib/authz';
import { asyncHandler } from '../../lib/asyncHandler';
import { audit } from '../../lib/audit';
import { badRequest, notFound } from '../../lib/errors';
import { buildMeta, sendData } from '../../lib/http';
import { documentNumber } from '../../lib/ids';
import { paginationArgs, paginationSchema, safeSort } from '../../lib/pagination';
import { Permissions } from '../../lib/permissions';
import { validate, validatedBody, validatedParams, validatedQuery } from '../../middleware/validate';
import { requirePermission } from '../../middleware/rbac';
import { cancelWorkOrder, completeWorkOrder, consumeWorkOrder, releaseWorkOrder } from './service';

const createSchema = z.object({
  itemId: z.string().uuid(),
  bomVersionId: z.string().uuid(),
  plantId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  outputBinId: z.string().uuid().optional(),
  quantityPlanned: z.number().positive(),
  priority: z.number().int().min(1).max(5).default(3),
  dueDate: z.string().datetime().optional(),
  plannedStart: z.string().datetime().optional(),
  plannedEnd: z.string().datetime().optional(),
  notes: z.string().trim().max(2000).optional(),
});

const listSchema = paginationSchema.extend({
  status: z
    .enum(['DRAFT', 'RESERVED', 'RELEASED', 'IN_PROGRESS', 'QUALITY_HOLD', 'COMPLETED', 'DISPATCH_READY', 'CANCELLED'])
    .optional(),
  plantId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  itemId: z.string().uuid().optional(),
});

const idParams = z.object({ id: z.string().uuid() });

const completeSchema = z.object({
  quantityProduced: z.number().positive(),
  quantityRejected: z.number().min(0).default(0),
  notes: z.string().trim().max(2000).optional(),
});

const downtimeSchema = z.object({
  plantId: z.string().uuid(),
  workOrderId: z.string().uuid().optional(),
  reason: z.string().trim().min(3).max(200),
  category: z.enum(['MACHINE', 'MATERIAL', 'LABOUR', 'QUALITY', 'UTILITY', 'OTHER']),
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime().optional(),
  notes: z.string().trim().max(1000).optional(),
});

export const productionRouter = Router();

productionRouter.get(
  '/',
  requirePermission(Permissions.WorkOrderRead),
  validate({ query: listSchema }),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<z.infer<typeof listSchema>>(req);
    const where = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.plantId ? { plantId: query.plantId } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(query.itemId ? { itemId: query.itemId } : {}),
      ...(req.auth!.role !== 'SUPER_ADMIN' && req.auth!.plantId ? { plantId: req.auth!.plantId } : {}),
      ...(query.search
        ? {
            OR: [
              { number: { contains: query.search, mode: 'insensitive' as const } },
              { item: { sku: { contains: query.search, mode: 'insensitive' as const } } },
            ],
          }
        : {}),
    };
    const orderBy = safeSort(
      query,
      { dueDate: 'dueDate', priority: 'priority', createdAt: 'createdAt', number: 'number' },
      'createdAt',
    );
    const [orders, total] = await Promise.all([
      prisma.workOrder.findMany({
        where,
        ...paginationArgs(query),
        orderBy,
        include: {
          item: true,
          plant: { select: { id: true, code: true, name: true } },
          warehouse: { select: { id: true, code: true, name: true } },
          bom: { select: { id: true, version: true, status: true } },
          _count: { select: { reservations: true, productionBatches: true } },
        },
      }),
      prisma.workOrder.count({ where }),
    ]);
    sendData(res, orders, { meta: buildMeta(query.page, query.pageSize, total) });
  }),
);

productionRouter.post(
  '/',
  requirePermission(Permissions.WorkOrderWrite),
  validate({ body: createSchema }),
  asyncHandler(async (req, res) => {
    const input = validatedBody<z.infer<typeof createSchema>>(req);
    assertPlantAccess(req.auth!, input.plantId);
    const [item, bom, warehouse, outputBin] = await Promise.all([
      prisma.item.findUnique({ where: { id: input.itemId } }),
      prisma.bom.findUnique({ where: { id: input.bomVersionId } }),
      prisma.warehouse.findUnique({ where: { id: input.warehouseId } }),
      input.outputBinId ? prisma.bin.findUnique({ where: { id: input.outputBinId } }) : null,
    ]);
    if (!item) throw notFound('Item');
    if (!bom) throw notFound('BOM');
    if (!warehouse) throw notFound('Warehouse');
    if (item.type !== 'FINISHED_GOOD') throw badRequest('Work orders can only produce finished goods');
    if (bom.itemId !== item.id) throw badRequest('BOM does not produce the selected item');
    if (warehouse.plantId !== input.plantId) throw badRequest('Warehouse does not belong to plant');
    assertWarehouseAccess(req.auth!, warehouse);
    if (outputBin && outputBin.warehouseId !== warehouse.id) {
      throw badRequest('Output bin does not belong to the work order warehouse');
    }
    const order = await prisma.workOrder.create({
      data: {
        number: documentNumber('WO'),
        itemId: input.itemId,
        bomVersionId: input.bomVersionId,
        plantId: input.plantId,
        warehouseId: input.warehouseId,
        outputBinId: input.outputBinId,
        quantityPlanned: new Decimal(input.quantityPlanned),
        priority: input.priority,
        dueDate: input.dueDate ? new Date(input.dueDate) : null,
        plannedStart: input.plannedStart ? new Date(input.plannedStart) : null,
        plannedEnd: input.plannedEnd ? new Date(input.plannedEnd) : null,
        notes: input.notes,
        createdById: req.auth!.userId,
      },
      include: { item: true, bom: true, warehouse: true },
    });
    await audit(prisma, req, {
      action: 'work_order.created',
      entityType: 'WorkOrder',
      entityId: order.id,
      plantId: order.plantId,
      warehouseId: order.warehouseId,
      after: order,
    });
    sendData(res, order, { status: 201 });
  }),
);

productionRouter.get(
  '/:id',
  requirePermission(Permissions.WorkOrderRead),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<z.infer<typeof idParams>>(req);
    const order = await prisma.workOrder.findUnique({
      where: { id },
      include: {
        item: true,
        plant: true,
        warehouse: true,
        outputBin: true,
        bom: { include: { lines: { include: { component: true } } } },
        reservations: {
          include: {
            item: true,
            allocations: { include: { batch: true, inventoryBalance: true } },
            consumptions: true,
          },
        },
        consumptions: { include: { item: true, batch: true } },
        productionBatches: { include: { batch: true, inspections: { include: { results: true } } } },
        inspections: { include: { results: true } },
        dispatches: { include: { lines: { include: { batch: true, item: true } } } },
        downtimeEvents: true,
      },
    });
    if (!order) throw notFound('Work order');
    assertPlantAccess(req.auth!, order.plantId);
    sendData(res, order);
  }),
);

productionRouter.post(
  '/:id/release',
  requirePermission(Permissions.WorkOrderRelease),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<z.infer<typeof idParams>>(req);
    const result = await releaseWorkOrder(id, req);
    await audit(prisma, req, {
      action: 'work_order.released',
      entityType: 'WorkOrder',
      entityId: id,
      plantId: result.workOrder.plantId,
      warehouseId: result.workOrder.warehouseId,
      after: {
        status: result.workOrder.status,
        requirements: result.requirements.map((requirement) => ({
          sku: requirement.itemSku,
          quantity: requirement.requiredQty.toString(),
          uom: requirement.uom,
        })),
      },
    });
    sendData(res, result);
  }),
);

productionRouter.post(
  '/:id/consume',
  requirePermission(Permissions.WorkOrderConsume),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<z.infer<typeof idParams>>(req);
    const result = await consumeWorkOrder(id, req);
    await audit(prisma, req, {
      action: 'work_order.materials_consumed',
      entityType: 'WorkOrder',
      entityId: id,
      plantId: result.workOrder.plantId,
      warehouseId: result.workOrder.warehouseId,
      after: { status: result.workOrder.status, reservationsConsumed: result.reservationsConsumed },
    });
    sendData(res, result);
  }),
);

productionRouter.post(
  '/:id/complete',
  requirePermission(Permissions.WorkOrderComplete),
  validate({ params: idParams, body: completeSchema }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<z.infer<typeof idParams>>(req);
    const input = validatedBody<z.infer<typeof completeSchema>>(req);
    const result = await completeWorkOrder(id, input, req);
    await audit(prisma, req, {
      action: 'work_order.completed',
      entityType: 'WorkOrder',
      entityId: id,
      plantId: result.workOrder.plantId,
      warehouseId: result.workOrder.warehouseId,
      after: {
        status: result.workOrder.status,
        quantityProduced: input.quantityProduced,
        quantityRejected: input.quantityRejected,
        batchNumber: result.productionBatch.batchNumber,
      },
    });
    sendData(res, result);
  }),
);

productionRouter.post(
  '/:id/cancel',
  requirePermission(Permissions.WorkOrderWrite),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<z.infer<typeof idParams>>(req);
    const order = await cancelWorkOrder(id, req);
    await audit(prisma, req, {
      action: 'work_order.cancelled',
      entityType: 'WorkOrder',
      entityId: id,
      plantId: order.plantId,
      warehouseId: order.warehouseId,
      after: { status: order.status },
    });
    sendData(res, order);
  }),
);

productionRouter.post(
  '/downtime',
  requirePermission(Permissions.DowntimeWrite),
  validate({ body: downtimeSchema }),
  asyncHandler(async (req, res) => {
    const input = validatedBody<z.infer<typeof downtimeSchema>>(req);
    assertPlantAccess(req.auth!, input.plantId);
    const started = new Date(input.startedAt);
    const ended = input.endedAt ? new Date(input.endedAt) : null;
    if (ended && ended < started) throw badRequest('Downtime end must be after start');
    const event = await prisma.downtimeEvent.create({
      data: {
        plantId: input.plantId,
        workOrderId: input.workOrderId,
        reason: input.reason,
        category: input.category,
        startedAt: started,
        endedAt: ended,
        minutes: ended ? Math.round((ended.getTime() - started.getTime()) / 60000) : null,
        notes: input.notes,
      },
    });
    await audit(prisma, req, {
      action: 'downtime.recorded',
      entityType: 'DowntimeEvent',
      entityId: event.id,
      plantId: input.plantId,
      after: event,
    });
    sendData(res, event, { status: 201 });
  }),
);
