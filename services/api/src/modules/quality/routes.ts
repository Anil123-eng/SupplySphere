import { Router } from 'express';
import { Decimal } from '@prisma/client/runtime/library';
import { z } from 'zod';
import { prisma } from '../../db';
import { assertPlantAccess, assertSupplierScope } from '../../lib/authz';
import { asyncHandler } from '../../lib/asyncHandler';
import { audit } from '../../lib/audit';
import { badRequest, notFound } from '../../lib/errors';
import { buildMeta, sendData } from '../../lib/http';
import { documentNumber } from '../../lib/ids';
import { paginationArgs, paginationSchema } from '../../lib/pagination';
import { Permissions } from '../../lib/permissions';
import { validate, validatedBody, validatedParams, validatedQuery } from '../../middleware/validate';
import { requirePermission } from '../../middleware/rbac';
import { completeInspection } from './service';

const createSchema = z.object({
  type: z.enum(['INCOMING', 'IN_PROCESS', 'FINAL']),
  itemId: z.string().uuid(),
  batchId: z.string().uuid().optional(),
  workOrderId: z.string().uuid().optional(),
  productionBatchId: z.string().uuid().optional(),
  sampledQty: z.number().positive(),
  notes: z.string().trim().max(2000).optional(),
});

const listSchema = paginationSchema.extend({
  status: z.enum(['PENDING', 'PASSED', 'FAILED', 'ON_HOLD']).optional(),
  type: z.enum(['INCOMING', 'IN_PROCESS', 'FINAL']).optional(),
  batchId: z.string().uuid().optional(),
  workOrderId: z.string().uuid().optional(),
});

const completeSchema = z.object({
  status: z.enum(['PASSED', 'FAILED', 'ON_HOLD']),
  rejectedQty: z.number().min(0).default(0),
  notes: z.string().trim().max(2000).optional(),
  results: z
    .array(
      z.object({
        parameter: z.string().trim().min(1).max(120),
        expectedValue: z.string().trim().max(120),
        actualValue: z.string().trim().max(120),
        passed: z.boolean(),
      }),
    )
    .max(100)
    .default([]),
});

const idParams = z.object({ id: z.string().uuid() });

export const qualityRouter = Router();

qualityRouter.get(
  '/',
  requirePermission(Permissions.QualityRead),
  validate({ query: listSchema }),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<z.infer<typeof listSchema>>(req);
    const where = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.batchId ? { batchId: query.batchId } : {}),
      ...(query.workOrderId ? { workOrderId: query.workOrderId } : {}),
      ...(req.auth!.role === 'SUPPLIER'
        ? { batch: { supplierId: req.auth!.supplierId ?? '__none__' } }
        : {}),
      ...(query.search
        ? {
            OR: [
              { inspectionNumber: { contains: query.search, mode: 'insensitive' as const } },
              { item: { sku: { contains: query.search, mode: 'insensitive' as const } } },
            ],
          }
        : {}),
    };
    const [inspections, total] = await Promise.all([
      prisma.qualityInspection.findMany({
        where,
        ...paginationArgs(query),
        orderBy: { createdAt: 'desc' },
        include: {
          item: true,
          batch: true,
          workOrder: { select: { id: true, number: true, status: true } },
          productionBatch: true,
          results: true,
        },
      }),
      prisma.qualityInspection.count({ where }),
    ]);
    sendData(res, inspections, { meta: buildMeta(query.page, query.pageSize, total) });
  }),
);

qualityRouter.post(
  '/',
  requirePermission(Permissions.QualityInspect),
  validate({ body: createSchema }),
  asyncHandler(async (req, res) => {
    const input = validatedBody<z.infer<typeof createSchema>>(req);
    const [item, batch, productionBatch] = await Promise.all([
      prisma.item.findUnique({ where: { id: input.itemId } }),
      input.batchId ? prisma.batch.findUnique({ where: { id: input.batchId } }) : null,
      input.productionBatchId
        ? prisma.productionBatch.findUnique({ where: { id: input.productionBatchId } })
        : null,
    ]);
    if (!item) throw notFound('Item');
    if (input.type === 'INCOMING' && !batch) throw badRequest('Incoming inspection requires a batch');
    if (input.type === 'FINAL' && !productionBatch) {
      throw badRequest('Final inspection requires a production batch');
    }
    if (batch && batch.itemId !== item.id) throw badRequest('Batch does not match item');
    if (productionBatch && productionBatch.itemId !== item.id) {
      throw badRequest('Production batch does not match item');
    }
    if (batch) assertSupplierScope(req.auth!, batch.supplierId);
    const inspection = await prisma.qualityInspection.create({
      data: {
        inspectionNumber: documentNumber('QC'),
        type: input.type,
        itemId: input.itemId,
        batchId: input.batchId,
        workOrderId: input.workOrderId,
        productionBatchId: input.productionBatchId,
        sampledQty: new Decimal(input.sampledQty),
        notes: input.notes,
      },
      include: { item: true, batch: true, productionBatch: true },
    });
    await audit(prisma, req, {
      action: 'quality.inspection_created',
      entityType: 'QualityInspection',
      entityId: inspection.id,
      after: inspection,
    });
    sendData(res, inspection, { status: 201 });
  }),
);

qualityRouter.get(
  '/:id',
  requirePermission(Permissions.QualityRead),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<z.infer<typeof idParams>>(req);
    const inspection = await prisma.qualityInspection.findUnique({
      where: { id },
      include: {
        item: true,
        batch: { include: { supplier: true, balances: true } },
        productionBatch: { include: { workOrder: true, batch: true } },
        workOrder: true,
        results: true,
      },
    });
    if (!inspection) throw notFound('Quality inspection');
    if (inspection.batch) assertSupplierScope(req.auth!, inspection.batch.supplierId);
    if (inspection.workOrder) assertPlantAccess(req.auth!, inspection.workOrder.plantId);
    sendData(res, inspection);
  }),
);

qualityRouter.post(
  '/:id/complete',
  requirePermission(Permissions.QualityInspect),
  validate({ params: idParams, body: completeSchema }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<z.infer<typeof idParams>>(req);
    const input = validatedBody<z.infer<typeof completeSchema>>(req);
    const result = await completeInspection(id, input, req);
    await audit(prisma, req, {
      action: 'quality.inspection_completed',
      entityType: 'QualityInspection',
      entityId: id,
      after: {
        status: input.status,
        rejectedQty: input.rejectedQty,
        batchStatus: result.batchStatus,
        workOrderStatus: result.workOrderStatus,
      },
    });
    sendData(res, result);
  }),
);
