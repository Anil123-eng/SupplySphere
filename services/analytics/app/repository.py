from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Protocol

from psycopg_pool import AsyncConnectionPool


class AnalyticsRepository(Protocol):
    async def supplier_performance(self, days: int, plant_id: str | None) -> list[dict[str, Any]]: ...
    async def inventory_aging(self, days: int, plant_id: str | None) -> list[dict[str, Any]]: ...
    async def production_yield(self, days: int, plant_id: str | None) -> list[dict[str, Any]]: ...
    async def order_fulfillment(self, days: int, plant_id: str | None) -> list[dict[str, Any]]: ...
    async def downtime(self, days: int, plant_id: str | None) -> list[dict[str, Any]]: ...
    async def ping(self) -> bool: ...


class PostgresAnalyticsRepository:
    """Read-only queries against the API-owned PostgreSQL schema.

    The analytics database role must have SELECT only. All queries are
    parameterized and capped by a date window.
    """

    def __init__(self, pool: AsyncConnectionPool):
        self.pool = pool

    async def _fetch(self, query: str, params: tuple[Any, ...]) -> list[dict[str, Any]]:
        async with self.pool.connection() as conn:
            async with conn.cursor() as cursor:
                await cursor.execute(query, params)
                columns = [description.name for description in cursor.description or []]
                rows = await cursor.fetchall()
                return [dict(zip(columns, row, strict=False)) for row in rows]

    async def ping(self) -> bool:
        rows = await self._fetch("SELECT 1 AS ok", ())
        return bool(rows and rows[0]["ok"] == 1)

    async def supplier_performance(self, days: int, plant_id: str | None) -> list[dict[str, Any]]:
        query = """
        WITH scoped_po AS (
          SELECT po.*
          FROM "PurchaseOrder" po
          WHERE po."createdAt" >= now() - make_interval(days => %s)
            AND (%s::uuid IS NULL OR po."plantId" = %s::uuid)
        ),
        po_metrics AS (
          SELECT "supplierId", COUNT(*)::int AS purchase_orders, COALESCE(SUM(subtotal), 0) AS spend
          FROM scoped_po GROUP BY "supplierId"
        ),
        receipt_metrics AS (
          SELECT po."supplierId",
                 COUNT(gr.id)::int AS receipts,
                 COALESCE(AVG(CASE
                   WHEN po."expectedDate" IS NULL OR gr."receivedAt" <= po."expectedDate" THEN 1.0
                   ELSE 0.0 END) * 100, 0) AS on_time
          FROM "GoodsReceipt" gr
          JOIN scoped_po po ON po.id = gr."purchaseOrderId"
          GROUP BY po."supplierId"
        ),
        quality_metrics AS (
          SELECT b."supplierId",
                 COALESCE(AVG(CASE
                   WHEN qi.status = 'PASSED' THEN 1.0
                   WHEN qi.status = 'FAILED' THEN 0.0
                   ELSE NULL END) * 100, 0) AS quality
          FROM "QualityInspection" qi
          JOIN "Batch" b ON b.id = qi."batchId"
          WHERE qi.type = 'INCOMING'
            AND qi."createdAt" >= now() - make_interval(days => %s)
          GROUP BY b."supplierId"
        )
        SELECT s.id AS supplier_id,
               s.name AS supplier_name,
               COALESCE(pm.purchase_orders, 0) AS purchase_orders,
               COALESCE(pm.spend, 0) AS spend,
               ROUND(COALESCE(rm.on_time, 0)::numeric, 2) AS on_time_delivery_percent,
               ROUND(COALESCE(qm.quality, 0)::numeric, 2) AS quality_acceptance_percent,
               ROUND((COALESCE(rm.on_time, 0) * 0.5 + COALESCE(qm.quality, 0) * 0.5)::numeric, 2) AS score
        FROM "Supplier" s
        LEFT JOIN po_metrics pm ON pm."supplierId" = s.id
        LEFT JOIN receipt_metrics rm ON rm."supplierId" = s.id
        LEFT JOIN quality_metrics qm ON qm."supplierId" = s.id
        WHERE COALESCE(pm.purchase_orders, 0) > 0 OR COALESCE(rm.receipts, 0) > 0
        ORDER BY score DESC, s.name ASC
        LIMIT 200
        """
        rows = await self._fetch(query, (days, plant_id, plant_id, days))
        for row in rows:
            for key in ("spend", "on_time_delivery_percent", "quality_acceptance_percent", "score"):
                row[key] = float(row[key] or 0)
        return rows

    async def inventory_aging(self, days: int, plant_id: str | None) -> list[dict[str, Any]]:
        query = """
        SELECT i.id AS item_id, i.sku, i.name AS item_name, w.code AS warehouse_code,
               GREATEST(EXTRACT(DAY FROM now() - bt."receivedAt")::int, 0) AS age_days,
               CASE
                 WHEN bt."receivedAt" >= now() - interval '30 days' THEN '0-30'
                 WHEN bt."receivedAt" >= now() - interval '60 days' THEN '31-60'
                 WHEN bt."receivedAt" >= now() - interval '90 days' THEN '61-90'
                 ELSE '90+'
               END AS bucket,
               SUM(b."onHandQuantity") AS quantity,
               SUM(b."onHandQuantity" * i."standardCost") AS value
        FROM "InventoryBalance" b
        JOIN "Item" i ON i.id = b."itemId"
        JOIN "Warehouse" w ON w.id = b."warehouseId"
        JOIN "Batch" bt ON bt.id = b."batchId"
        WHERE b."onHandQuantity" > 0
          AND (%s::uuid IS NULL OR w."plantId" = %s::uuid)
          AND bt."receivedAt" >= now() - make_interval(days => %s)
        GROUP BY i.id, i.sku, i.name, w.code, bt."receivedAt"
        ORDER BY age_days DESC, i.sku ASC
        LIMIT 1000
        """
        rows = await self._fetch(query, (plant_id, plant_id, max(days, 1)))
        for row in rows:
            row["quantity"] = float(row["quantity"] or 0)
            row["value"] = float(row["value"] or 0)
            row["age_days"] = int(row["age_days"] or 0)
        return rows

    async def production_yield(self, days: int, plant_id: str | None) -> list[dict[str, Any]]:
        query = """
        SELECT wo.id AS work_order_id, wo.number AS work_order_number, wo.status,
               wo."quantityPlanned" AS planned_quantity,
               COALESCE(SUM(pb."quantityProduced"), wo."quantityProduced", 0) AS produced_quantity,
               COALESCE(SUM(pb."quantityRejected"), wo."quantityRejected", 0) AS rejected_quantity,
               CASE WHEN wo."quantityPlanned" > 0 THEN
                 ROUND((COALESCE(SUM(pb."quantityProduced"), 0) / wo."quantityPlanned" * 100)::numeric, 2)
               ELSE 0 END AS yield_percent
        FROM "WorkOrder" wo
        LEFT JOIN "ProductionBatch" pb ON pb."workOrderId" = wo.id
        WHERE wo."createdAt" >= now() - make_interval(days => %s)
          AND (%s::uuid IS NULL OR wo."plantId" = %s::uuid)
        GROUP BY wo.id
        ORDER BY wo."createdAt" DESC
        LIMIT 1000
        """
        rows = await self._fetch(query, (days, plant_id, plant_id))
        for row in rows:
            row["planned_quantity"] = float(row["planned_quantity"] or 0)
            row["produced_quantity"] = float(row["produced_quantity"] or 0)
            row["rejected_quantity"] = float(row["rejected_quantity"] or 0)
            row["yield_percent"] = float(row["yield_percent"] or 0)
        return rows

    async def order_fulfillment(self, days: int, plant_id: str | None) -> list[dict[str, Any]]:
        query = """
        SELECT po.id AS purchase_order_id, po.number AS purchase_order_number, po.status,
               po.subtotal AS ordered_value,
               COALESCE(SUM(grl."acceptedQty"), 0) AS received_quantity,
               COALESCE(SUM(pol.quantity), 0) AS ordered_quantity,
               CASE WHEN MIN(gr."receivedAt") IS NULL THEN NULL
                    WHEN MIN(gr."receivedAt") <= po."expectedDate" THEN true
                    ELSE false END AS on_time
        FROM "PurchaseOrder" po
        LEFT JOIN "PurchaseOrderLine" pol ON pol."purchaseOrderId" = po.id
        LEFT JOIN "GoodsReceiptLine" grl ON grl."purchaseOrderLineId" = pol.id
        LEFT JOIN "GoodsReceipt" gr ON gr.id = grl."goodsReceiptId"
        WHERE po."createdAt" >= now() - make_interval(days => %s)
          AND (%s::uuid IS NULL OR po."plantId" = %s::uuid)
        GROUP BY po.id
        ORDER BY po."createdAt" DESC
        LIMIT 1000
        """
        rows = await self._fetch(query, (days, plant_id, plant_id))
        for row in rows:
            row["ordered_value"] = float(row["ordered_value"] or 0)
            row["received_quantity"] = float(row["received_quantity"] or 0)
            row["ordered_quantity"] = float(row["ordered_quantity"] or 0)
        return rows

    async def downtime(self, days: int, plant_id: str | None) -> list[dict[str, Any]]:
        query = """
        SELECT category, reason, COUNT(*)::int AS events,
               COALESCE(SUM(COALESCE(minutes,
                 EXTRACT(EPOCH FROM (COALESCE("endedAt", now()) - "startedAt")) / 60)), 0) AS minutes
        FROM "DowntimeEvent"
        WHERE "startedAt" >= now() - make_interval(days => %s)
          AND (%s::uuid IS NULL OR "plantId" = %s::uuid)
        GROUP BY category, reason
        ORDER BY minutes DESC
        LIMIT 200
        """
        rows = await self._fetch(query, (days, plant_id, plant_id))
        for row in rows:
            row["minutes"] = float(row["minutes"] or 0)
            row["events"] = int(row["events"] or 0)
        return rows


async def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()
