import { Router } from 'express';
import { Decimal } from '@prisma/client/runtime/library';
import { parse } from 'csv-parse/sync';
import { stringify } from 'csv-stringify/sync';
import { z } from 'zod';
import { prisma } from '../../db';
import { asyncHandler } from '../../lib/asyncHandler';
import { badRequest, conflict, notFound, unprocessable } from '../../lib/errors';
import { buildMeta, sendData } from '../../lib/http';
import { paginationArgs, paginationSchema } from '../../lib/pagination';
import { Permissions } from '../../lib/permissions';
import { validate, validatedBody, validatedParams, validatedQuery } from '../../middleware/validate';
import { requirePermission } from '../../middleware/rbac';
import { createIntegrationJob, executeIntegrationJob, runSynchronouslyOrQueue } from './service';

const syncSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(160),
});

const labelSchema = z.object({
  dispatchId: z.string().uuid(),
  carrier: z.string().trim().max(120).optional(),
  idempotencyKey: z.string().trim().min(8).max(160),
});

const scanSchema = z.object({
  code: z.string().trim().min(1).max(300),
});

const itemImportSchema = z.object({
  sku: z.string().trim().min(2).max(60),
  name: z.string().trim().min(2).max(180),
  type: z.enum(['RAW_MATERIAL', 'COMPONENT', 'FINISHED_GOOD', 'PACKAGING']),
  baseUom: z.string().trim().min(1).max(12),
  standardCost: z.coerce.number().min(0),
  reorderPoint: z.coerce.number().min(0),
  safetyPoint: z.coerce.number().min(0).optional(),
  safetyStock: z.coerce.number().min(0).optional(),
  leadTimeDays: z.coerce.number().int().min(0).max(365),
  requiresInspection: z
    .string()
    .optional()
    .transform((value) => ['true', '1', 'yes'].includes((value ?? '').toLowerCase())),
});

export const integrationsRouter = Router();

integrationsRouter.get(
  '/jobs',
  requirePermission(Permissions.AdminJobs),
  validate({
    query: paginationSchema.extend({
      status: z.enum(['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'RETRYING']).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<z.infer<typeof paginationSchema> & { status?: string }>(req);
    const where = query.status ? { status: query.status as never } : {};
    const [jobs, total] = await Promise.all([
      prisma.integrationJob.findMany({
        where,
        ...paginationArgs(query),
        orderBy: { createdAt: 'desc' },
        include: { supplier: { select: { id: true, code: true, name: true } } },
      }),
      prisma.integrationJob.count({ where }),
    ]);
    sendData(res, jobs, { meta: buildMeta(query.page, query.pageSize, total) });
  }),
);

integrationsRouter.get(
  '/jobs/:id',
  requirePermission(Permissions.AdminJobs),
  validate({ params: z.object({ id: z.string().uuid() }) }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<{ id: string }>(req);
    const job = await prisma.integrationJob.findUnique({ where: { id } });
    if (!job) throw notFound('Integration job');
    sendData(res, job);
  }),
);

integrationsRouter.post(
  '/jobs/:id/retry',
  requirePermission(Permissions.AdminJobs),
  validate({ params: z.object({ id: z.string().uuid() }) }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<{ id: string }>(req);
    const job = await prisma.integrationJob.findUnique({ where: { id } });
    if (!job) throw notFound('Integration job');
    if (job.status === 'RUNNING') throw conflict('Job is currently running');
    await prisma.integrationJob.update({
      where: { id },
      data: { status: 'QUEUED', error: null, finishedAt: null },
    });
    const updated = await runSynchronouslyOrQueue(id);
    sendData(res, updated);
  }),
);

integrationsRouter.post(
  '/suppliers/:supplierId/sync',
  requirePermission(Permissions.IntegrationRun),
  validate({
    params: z.object({ supplierId: z.string().uuid() }),
    body: syncSchema,
  }),
  asyncHandler(async (req, res) => {
    const { supplierId } = validatedParams<{ supplierId: string }>(req);
    const input = validatedBody<z.infer<typeof syncSchema>>(req);
    const supplier = await prisma.supplier.findUnique({ where: { id: supplierId } });
    if (!supplier) throw notFound('Supplier');
    const { job, replayed } = await createIntegrationJob({
      name: 'supplier.sync',
      idempotencyKey: input.idempotencyKey,
      payload: { supplierId },
      supplierId,
      createdById: req.auth!.userId,
    });
    const finalJob = replayed && job.status === 'SUCCEEDED' ? job : await runSynchronouslyOrQueue(job.id);
    sendData(res, finalJob, {
      status: replayed ? 200 : finalJob.status === 'SUCCEEDED' ? 201 : 202,
      headers: { 'Idempotent-Replay': replayed ? 'true' : 'false' },
    });
  }),
);

integrationsRouter.post(
  '/shipping/labels',
  requirePermission(Permissions.IntegrationRun),
  validate({ body: labelSchema }),
  asyncHandler(async (req, res) => {
    const input = validatedBody<z.infer<typeof labelSchema>>(req);
    const dispatch = await prisma.dispatch.findUnique({ where: { id: input.dispatchId } });
    if (!dispatch) throw notFound('Dispatch');
    const { job, replayed } = await createIntegrationJob({
      name: 'shipping.label',
      idempotencyKey: input.idempotencyKey,
      payload: { dispatchId: input.dispatchId, carrier: input.carrier ?? dispatch.carrier ?? 'SANDBOX' },
      createdById: req.auth!.userId,
    });
    const finalJob = replayed && job.status === 'SUCCEEDED' ? job : await runSynchronouslyOrQueue(job.id);
    sendData(res, finalJob, {
      status: replayed ? 200 : finalJob.status === 'SUCCEEDED' ? 201 : 202,
      headers: { 'Idempotent-Replay': replayed ? 'true' : 'false' },
    });
  }),
);

integrationsRouter.post(
  '/scan',
  requirePermission(Permissions.InventoryRead),
  validate({ body: scanSchema }),
  asyncHandler(async (req, res) => {
    const { code } = validatedBody<z.infer<typeof scanSchema>>(req);
    if (code.startsWith('SS:')) {
      const [, type, id] = code.split(':');
      if (!id) throw badRequest('Malformed SupplySphere barcode');
      if (type === 'ITEM') {
        const item = await prisma.item.findUnique({ where: { id } });
        if (!item) throw notFound('Item');
        sendData(res, { type: 'ITEM', item, code });
        return;
      }
      if (type === 'BATCH') {
        const batch = await prisma.batch.findUnique({
          where: { id },
          include: { item: true, balances: true, supplier: true },
        });
        if (!batch) throw notFound('Batch');
        sendData(res, { type: 'BATCH', batch, code });
        return;
      }
      if (type === 'DISPATCH') {
        const dispatch = await prisma.dispatch.findUnique({
          where: { id },
          include: { lines: { include: { item: true, batch: true } }, warehouse: true },
        });
        if (!dispatch) throw notFound('Dispatch');
        sendData(res, { type: 'DISPATCH', dispatch, code });
        return;
      }
      throw badRequest('Unknown barcode entity type');
    }

    const [item, batch] = await Promise.all([
      prisma.item.findUnique({ where: { sku: code } }),
      prisma.batch.findFirst({ where: { batchNumber: code }, include: { item: true, balances: true } }),
    ]);
    if (item) {
      sendData(res, { type: 'ITEM', item, code });
      return;
    }
    if (batch) {
      sendData(res, { type: 'BATCH', batch, code });
      return;
    }
    throw notFound('Barcode');
  }),
);

integrationsRouter.get(
  '/export/:type',
  requirePermission(Permissions.ReportsRead),
  validate({ params: z.object({ type: z.enum(['items', 'suppliers', 'inventory', 'purchase-orders']) }) }),
  asyncHandler(async (req, res) => {
    const { type } = validatedParams<{ type: 'items' | 'suppliers' | 'inventory' | 'purchase-orders' }>(req);
    let rows: Record<string, unknown>[] = [];
    if (type === 'items') {
      const items = await prisma.item.findMany({ orderBy: { sku: 'asc' } });
      rows = items.map((item) => ({
        sku: item.sku,
        name: item.name,
        type: item.type,
        baseUom: item.baseUom,
        standardCost: item.standardCost.toString(),
        reorderPoint: item.reorderPoint.toString(),
        safetyStock: item.safetyStock.toString(),
        leadTimeDays: item.leadTimeDays,
        requiresInspection: item.requiresInspection,
      }));
    } else if (type === 'suppliers') {
      const suppliers = await prisma.supplier.findMany({ orderBy: { code: 'asc' } });
      rows = suppliers.map((supplier) => ({
        code: supplier.code,
        name: supplier.name,
        contactEmail: supplier.contactEmail,
        contactPhone: supplier.contactPhone ?? '',
        leadTimeDays: supplier.leadTimeDays,
        status: supplier.status,
      }));
    } else if (type === 'inventory') {
      const balances = await prisma.inventoryBalance.findMany({
        include: { item: true, warehouse: true, bin: true, batch: true },
        orderBy: { updatedAt: 'desc' },
      });
      rows = balances.map((balance) => ({
        sku: balance.item.sku,
        itemName: balance.item.name,
        warehouse: balance.warehouse.code,
        bin: balance.bin.code,
        batchNumber: balance.batch.batchNumber,
        onHand: balance.onHandQuantity.toString(),
        reserved: balance.reservedQuantity.toString(),
        available: new Decimal(balance.onHandQuantity).minus(balance.reservedQuantity).toString(),
        uom: balance.item.baseUom,
        batchStatus: balance.batch.status,
      }));
    } else {
      const orders = await prisma.purchaseOrder.findMany({
        include: { supplier: true, lines: { include: { item: true } } },
        orderBy: { createdAt: 'desc' },
      });
      rows = orders.flatMap((order) =>
        order.lines.map((line) => ({
          number: order.number,
          status: order.status,
          supplier: order.supplier.name,
          sku: line.item.sku,
          quantity: line.quantity.toString(),
          receivedQty: line.receivedQty.toString(),
          uom: line.uom,
          unitCost: line.unitCost.toString(),
          currency: order.currency,
          expectedDate: order.expectedDate?.toISOString() ?? '',
        })),
      );
    }
    const csv = stringify(rows, { header: true });
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="supplysphere-${type}-${Date.now()}.csv"`);
    res.status(200).send(csv);
  }),
);

integrationsRouter.post(
  '/import/items',
  requirePermission(Permissions.ItemWrite),
  asyncHandler(async (req, res) => {
    const body = typeof req.body === 'string' ? req.body : '';
    if (!body.trim()) throw badRequest('CSV body is required');
    if (body.length > 2_000_000) throw badRequest('CSV exceeds the 2 MB limit');
    let rawRows: Record<string, string>[];
    try {
      rawRows = parse(body, { columns: true, skip_empty_lines: true, trim: true, bom: true });
    } catch (error) {
      throw badRequest('Malformed CSV', error instanceof Error ? error.message : undefined);
    }
    if (rawRows.length === 0) throw badRequest('CSV contains no rows');
    if (rawRows.length > 2000) throw badRequest('CSV exceeds 2000 rows');

    const parsed: Array<{ row: number; value: z.infer<typeof itemImportSchema> }> = [];
    const errors: Array<{ row: number; field: string; message: string }> = [];
    rawRows.forEach((row, index) => {
      const result = itemImportSchema.safeParse(row);
      if (!result.success) {
        for (const issue of result.error.issues) {
          errors.push({
            row: index + 2,
            field: issue.path.join('.'),
            message: issue.message,
          });
        }
      } else {
        parsed.push({ row: index + 2, value: result.data });
      }
    });
    if (errors.length > 0) throw unprocessable('CSV validation failed; no rows were imported', errors);

    const result = await prisma.$transaction(async (tx) => {
      let created = 0;
      let updated = 0;
      for (const { value } of parsed) {
        const existing = await tx.item.findUnique({ where: { sku: value.sku.toUpperCase() } });
        const data = {
          sku: value.sku.toUpperCase(),
          name: value.name,
          type: value.type,
          baseUom: value.baseUom,
          standardCost: new Decimal(value.standardCost),
          reorderPoint: new Decimal(value.reorderPoint),
          safetyStock: new Decimal(value.safetyStock ?? value.safetyPoint ?? 0),
          leadTimeDays: value.leadTimeDays,
          requiresInspection: value.requiresInspection,
          isActive: true,
        };
        await tx.item.upsert({
          where: { sku: data.sku },
          create: data,
          update: data,
        });
        if (existing) updated += 1;
        else created += 1;
      }
      return { created, updated, total: parsed.length };
    });
    sendData(res, result, { status: 201 });
  }),
);
