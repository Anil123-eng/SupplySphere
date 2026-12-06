import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config';
import { prisma } from '../../db';
import { asyncHandler } from '../../lib/asyncHandler';
import { badRequest, serviceUnavailable } from '../../lib/errors';
import { sendData } from '../../lib/http';
import { Permissions } from '../../lib/permissions';
import { requirePermission } from '../../middleware/rbac';

export const reportsRouter = Router();

async function proxyAnalytics(path: string, query: Record<string, unknown>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const url = `${config.analyticsServiceUrl}${path}${params.size ? `?${params.toString()}` : ''}`;
  let response: Response;
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(10_000),
      headers: {
        'x-service-token': config.pythonServiceToken,
        accept: 'application/json',
      },
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      throw serviceUnavailable('Analytics service timed out');
    }
    throw serviceUnavailable('Analytics service is unavailable');
  }
  const text = await response.text();
  if (!response.ok) {
    throw badRequest(`Analytics service rejected the request (${response.status})`, text.slice(0, 1000));
  }
  return text ? JSON.parse(text) : {};
}

reportsRouter.get(
  '/executive',
  requirePermission(Permissions.ReportsRead),
  asyncHandler(async (req, res) => {
    const plantId = req.auth!.plantId;
    const scoped = req.auth!.role === 'SUPER_ADMIN' || !plantId ? {} : { plantId };

    const [
      suppliers,
      openPurchaseOrders,
      pendingApprovals,
      workOrdersByStatus,
      quality,
      dispatches,
      lowStockRows,
      inventoryValueRows,
      recentActivity,
    ] = await Promise.all([
      prisma.supplier.count({ where: { status: 'ACTIVE' } }),
      prisma.purchaseOrder.count({
        where: { ...scoped, status: { in: ['APPROVED', 'PARTIALLY_RECEIVED'] } },
      }),
      prisma.purchaseOrder.count({ where: { ...scoped, status: 'PENDING_APPROVAL' } }),
      prisma.workOrder.groupBy({ by: ['status'], where: scoped, _count: { _all: true } }),
      prisma.qualityInspection.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.dispatch.aggregate({
        where: {
          ...scoped,
          status: 'DISPATCHED',
          dispatchedAt: { gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
        },
        _count: { _all: true },
      }),
      prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*)::bigint AS count
        FROM (
          SELECT i.id, i."reorderPoint", COALESCE(SUM(b."onHandQuantity"), 0) AS on_hand
          FROM "Item" i
          LEFT JOIN "InventoryBalance" b ON b."itemId" = i.id
          WHERE i."isActive" = true
          GROUP BY i.id
          HAVING COALESCE(SUM(b."onHandQuantity"), 0) <= i."reorderPoint"
        ) low_stock
      `,
      prisma.$queryRaw<Array<{ value: string }>>`
        SELECT COALESCE(SUM(b."onHandQuantity" * i."standardCost"), 0)::text AS value
        FROM "InventoryBalance" b
        JOIN "Item" i ON i.id = b."itemId"
      `,
      prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 10 }),
    ]);

    const qualityTotal = quality.reduce((sum, row) => sum + row._count._all, 0);
    const qualityPassed = quality.find((row) => row.status === 'PASSED')?._count._all ?? 0;
    const workOrderMap = Object.fromEntries(workOrdersByStatus.map((row) => [row.status, row._count._all]));

    sendData(res, {
      kpis: {
        activeSuppliers: suppliers,
        openPurchaseOrders,
        pendingApprovals,
        inventoryValue: inventoryValueRows[0]?.value ?? '0',
        lowStockItems: Number(lowStockRows[0]?.count ?? 0),
        dispatchesLast30Days: dispatches._count._all,
        qualityPassRate: qualityTotal ? Number(((qualityPassed / qualityTotal) * 100).toFixed(1)) : null,
      },
      workOrders: workOrderMap,
      qualityByStatus: Object.fromEntries(quality.map((row) => [row.status, row._count._all])),
      recentActivity,
    });
  }),
);

reportsRouter.get(
  '/low-stock',
  requirePermission(Permissions.ReportsRead),
  asyncHandler(async (_req, res) => {
    const rows = await prisma.$queryRaw<
      Array<{
        id: string;
        sku: string;
        name: string;
        baseUom: string;
        onHand: string;
        reorderPoint: string;
        safetyStock: string;
        shortage: string;
      }>
    >`
      SELECT i.id, i.sku, i.name, i."baseUom",
             COALESCE(SUM(b."onHandQuantity"), 0)::text AS "onHand",
             i."reorderPoint"::text AS "reorderPoint",
             i."safetyStock"::text AS "safetyStock",
             GREATEST(i."reorderPoint" + i."safetyStock" - COALESCE(SUM(b."onHandQuantity"), 0), 0)::text AS shortage
      FROM "Item" i
      LEFT JOIN "InventoryBalance" b ON b."itemId" = i.id
      WHERE i."isActive" = true
      GROUP BY i.id
      HAVING COALESCE(SUM(b."onHandQuantity"), 0) <= i."reorderPoint" + i."safetyStock"
      ORDER BY shortage DESC
      LIMIT 100
    `;
    sendData(res, rows);
  }),
);

const analyticsQuery = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
  plantId: z.string().uuid().optional(),
});

for (const [route, path] of [
  ['supplier-performance', '/api/v1/analytics/supplier-performance'],
  ['inventory-aging', '/api/v1/analytics/inventory-aging'],
  ['production-yield', '/api/v1/analytics/production-yield'],
  ['order-fulfillment', '/api/v1/analytics/order-fulfillment'],
  ['downtime', '/api/v1/analytics/downtime'],
] as const) {
  reportsRouter.get(
    `/${route}`,
    requirePermission(Permissions.ReportsRead),
    asyncHandler(async (req, res) => {
      const query = analyticsQuery.parse(req.query);
      const data = await proxyAnalytics(path, {
        ...query,
        plantId: query.plantId ?? req.auth!.plantId ?? undefined,
      });
      sendData(res, data);
    }),
  );
}
