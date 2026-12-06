import os
from typing import Any

from fastapi.testclient import TestClient

os.environ["PYTHON_SERVICE_TOKEN"] = "test-token"

from app.main import app, get_repository  # noqa: E402

client = TestClient(app)
HEADERS = {"x-service-token": "test-token"}


class FakeRepository:
    fail = False

    async def _guard(self):
        if self.fail:
            raise RuntimeError("database unavailable")

    async def supplier_performance(self, days: int, plant_id: str | None) -> list[dict[str, Any]]:
        await self._guard()
        return [
            {
                "supplier_id": "s1",
                "supplier_name": "Northstar",
                "purchase_orders": 2,
                "spend": 4200.0,
                "on_time_delivery_percent": 95.0,
                "quality_acceptance_percent": 98.0,
                "score": 96.5,
            }
        ]

    async def inventory_aging(self, days: int, plant_id: str | None) -> list[dict[str, Any]]:
        await self._guard()
        return [
            {
                "item_id": "i1",
                "sku": "RAW-ALUM",
                "item_name": "Aluminium",
                "warehouse_code": "WH-RAW",
                "age_days": 12,
                "bucket": "0-30",
                "quantity": 100.0,
                "value": 420.0,
            },
            {
                "item_id": "i2",
                "sku": "OLD-BOLT",
                "item_name": "Bolts",
                "warehouse_code": "WH-RAW",
                "age_days": 111,
                "bucket": "90+",
                "quantity": 50.0,
                "value": 7.5,
            },
        ]

    async def production_yield(self, days: int, plant_id: str | None) -> list[dict[str, Any]]:
        await self._guard()
        return [
            {
                "work_order_id": "w1",
                "work_order_number": "WO-1",
                "status": "DISPATCH_READY",
                "planned_quantity": 100.0,
                "produced_quantity": 97.0,
                "rejected_quantity": 3.0,
                "yield_percent": 97.0,
            }
        ]

    async def order_fulfillment(self, days: int, plant_id: str | None) -> list[dict[str, Any]]:
        await self._guard()
        return [
            {
                "purchase_order_id": "po1",
                "purchase_order_number": "PO-1",
                "status": "RECEIVED",
                "ordered_value": 1000.0,
                "received_quantity": 100.0,
                "ordered_quantity": 100.0,
                "on_time": True,
            }
        ]

    async def downtime(self, days: int, plant_id: str | None) -> list[dict[str, Any]]:
        await self._guard()
        return [
            {"category": "MACHINE", "reason": "Spindle fault", "events": 1, "minutes": 120.0}
        ]

    async def ping(self) -> bool:
        return True


fake = FakeRepository()
app.dependency_overrides[get_repository] = lambda: fake


def test_liveness_is_public():
    response = client.get("/health/live")
    assert response.status_code == 200
    assert response.json()["status"] == "alive"


def test_requires_service_token():
    response = client.get("/api/v1/analytics/supplier-performance")
    assert response.status_code == 401


def test_supplier_performance_success():
    response = client.get(
        "/api/v1/analytics/supplier-performance?days=30", headers=HEADERS
    )
    assert response.status_code == 200
    body = response.json()
    assert body["summary"]["supplierCount"] == 1
    assert body["rows"][0]["score"] == 96.5
    assert body["generatedAt"]


def test_inventory_aging_buckets():
    response = client.get("/api/v1/analytics/inventory-aging?days=365", headers=HEADERS)
    assert response.status_code == 200
    summary = response.json()["summary"]
    assert summary["bucketValue"]["0-30"] == 420.0
    assert summary["bucketValue"]["90+"] == 7.5


def test_production_yield_summary():
    response = client.get("/api/v1/analytics/production-yield", headers=HEADERS)
    assert response.status_code == 200
    assert response.json()["summary"]["yieldPercent"] == 97.0


def test_order_fulfillment_summary():
    response = client.get("/api/v1/analytics/order-fulfillment", headers=HEADERS)
    assert response.status_code == 200
    assert response.json()["summary"]["onTimeDeliveryPercent"] == 100.0


def test_downtime_summary():
    response = client.get("/api/v1/analytics/downtime", headers=HEADERS)
    assert response.status_code == 200
    assert response.json()["summary"]["totalMinutes"] == 120.0


def test_invalid_window_is_rejected():
    response = client.get(
        "/api/v1/analytics/supplier-performance?days=0", headers=HEADERS
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


def test_repository_failure_is_safe_503():
    fake.fail = True
    try:
        response = client.get(
            "/api/v1/analytics/supplier-performance", headers=HEADERS
        )
        assert response.status_code == 503
        assert response.json()["error"]["code"] == "ANALYTICS_UNAVAILABLE"
    finally:
        fake.fail = False
