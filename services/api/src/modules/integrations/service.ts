import { Prisma } from '@prisma/client';
import { config } from '../../config';
import { prisma } from '../../db';
import { logger } from '../../logger';
import { badRequest, conflict, notFound, serviceUnavailable } from '../../lib/errors';
import { resilientJsonRequest } from '../../lib/external';
import { documentNumber } from '../../lib/ids';

interface SupplierCatalogResponse {
  supplierId: string;
  syncedAt: string;
  items: Array<{ sku: string; name: string; availableQty: number; leadTimeDays: number }>;
}

interface ShippingLabelResponse {
  shipmentId: string;
  trackingNumber: string;
  labelUrl: string;
  carrier: string;
  createdAt: string;
}

async function supplierSync(payload: { supplierId: string }) {
  const supplier = await prisma.supplier.findUnique({ where: { id: payload.supplierId } });
  if (!supplier) throw notFound('Supplier');
  const result = await resilientJsonRequest<SupplierCatalogResponse>(
    `${config.supplierApiUrl}/api/suppliers/${supplier.id}/catalog`,
    {
      method: 'GET',
      idempotencyKey: `supplier-sync:${supplier.id}:${new Date().toISOString().slice(0, 10)}`,
    },
    { maxAttempts: config.integrationMaxRetries, timeoutMs: config.integrationTimeoutMs },
  );
  await prisma.supplier.update({
    where: { id: supplier.id },
    data: {
      externalId: result.supplierId,
      performanceScore: supplier.performanceScore ?? new Prisma.Decimal(85),
    },
  });
  return {
    supplierId: supplier.id,
    syncedAt: result.syncedAt,
    catalogSize: result.items?.length ?? 0,
  };
}

async function createShippingLabel(payload: { dispatchId: string; carrier?: string }) {
  const dispatch = await prisma.dispatch.findUnique({
    where: { id: payload.dispatchId },
    include: { lines: true },
  });
  if (!dispatch) throw notFound('Dispatch');
  if (dispatch.status === 'CANCELLED') throw conflict('Cannot create a label for a cancelled dispatch');
  const result = await resilientJsonRequest<ShippingLabelResponse>(
    `${config.shippingApiUrl}/api/shipments`,
    {
      method: 'POST',
      idempotencyKey: `shipping-label:${dispatch.id}`,
      body: JSON.stringify({
        dispatchNumber: dispatch.dispatchNumber,
        carrier: payload.carrier ?? dispatch.carrier ?? 'SANDBOX',
        lineCount: dispatch.lines.length,
        warehouseId: dispatch.warehouseId,
      }),
    },
    { maxAttempts: config.integrationMaxRetries, timeoutMs: config.integrationTimeoutMs },
  );
  await prisma.dispatch.update({
    where: { id: dispatch.id },
    data: { trackingNumber: result.trackingNumber, carrier: result.carrier },
  });
  return result;
}

export async function executeIntegrationJob(jobId: string): Promise<void> {
  const job = await prisma.integrationJob.findUnique({ where: { id: jobId } });
  if (!job) throw notFound('Integration job');
  if (job.status === 'SUCCEEDED') return;
  await prisma.integrationJob.update({
    where: { id: jobId },
    data: {
      status: 'RUNNING',
      attempts: { increment: 1 },
      startedAt: job.startedAt ?? new Date(),
    },
  });
  try {
    let result: unknown;
    if (job.name === 'supplier.sync') {
      result = await supplierSync(job.payload as { supplierId: string });
    } else if (job.name === 'shipping.label') {
      result = await createShippingLabel(job.payload as { dispatchId: string; carrier?: string });
    } else {
      throw badRequest(`Unsupported integration job: ${job.name}`);
    }
    await prisma.integrationJob.update({
      where: { id: jobId },
      data: {
        status: 'SUCCEEDED',
        result: result as Prisma.InputJsonValue,
        error: null,
        finishedAt: new Date(),
      },
    });
  } catch (error) {
    const attempts = job.attempts + 1;
    await prisma.integrationJob.update({
      where: { id: jobId },
      data: {
        status: attempts >= job.maxAttempts ? 'FAILED' : 'RETRYING',
        error: error instanceof Error ? error.message.slice(0, 2000) : 'Unknown error',
        finishedAt: attempts >= job.maxAttempts ? new Date() : null,
      },
    });
    logger.error({ err: error, jobId, attempts }, 'integration job failed');
    throw error;
  }
}

export async function createIntegrationJob(input: {
  queue?: string;
  name: 'supplier.sync' | 'shipping.label';
  idempotencyKey: string;
  payload: Prisma.InputJsonValue;
  supplierId?: string;
  createdById?: string;
  maxAttempts?: number;
}) {
  const existing = await prisma.integrationJob.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
  });
  if (existing) return { job: existing, replayed: true };
  try {
    const job = await prisma.integrationJob.create({
      data: {
        queue: input.queue ?? 'integrations',
        name: input.name,
        idempotencyKey: input.idempotencyKey,
        payload: input.payload,
        supplierId: input.supplierId,
        createdById: input.createdById,
        maxAttempts: input.maxAttempts ?? Math.max(1, config.integrationMaxRetries),
      },
    });
    return { job, replayed: false };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const replay = await prisma.integrationJob.findUniqueOrThrow({
        where: { idempotencyKey: input.idempotencyKey },
      });
      return { job: replay, replayed: true };
    }
    throw error;
  }
}

export async function runSynchronouslyOrQueue(jobId: string) {
  if (config.isTest) {
    await executeIntegrationJob(jobId);
    return prisma.integrationJob.findUniqueOrThrow({ where: { id: jobId } });
  }
  try {
    const { enqueueIntegration } = await import('../../jobs/queue');
    const queued = await enqueueIntegration(jobId);
    if (!queued) {
      await executeIntegrationJob(jobId);
      return prisma.integrationJob.findUniqueOrThrow({ where: { id: jobId } });
    }
  } catch (error) {
    logger.warn({ err: error, jobId }, 'queue unavailable, falling back to synchronous execution');
    await executeIntegrationJob(jobId);
    return prisma.integrationJob.findUniqueOrThrow({ where: { id: jobId } });
  }
  return prisma.integrationJob.findUniqueOrThrow({ where: { id: jobId } });
}

export async function ensureExternalServicesReachable(): Promise<void> {
  if (config.isTest) return;
  try {
    await fetch(`${config.supplierApiUrl}/health`, { signal: AbortSignal.timeout(1500) });
  } catch {
    // Readiness is reported as degraded, not unavailable: the core API can still operate.
    logger.warn('supplier sandbox is not reachable; integrations may fail until it recovers');
  }
}

export { documentNumber, serviceUnavailable };
