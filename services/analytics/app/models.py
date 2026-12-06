from typing import Literal

from pydantic import BaseModel, Field


class SupplierPerformanceRow(BaseModel):
    supplier_id: str
    supplier_name: str
    purchase_orders: int
    spend: float
    on_time_delivery_percent: float
    quality_acceptance_percent: float
    score: float


class InventoryAgingRow(BaseModel):
    item_id: str
    sku: str
    item_name: str
    warehouse_code: str
    age_days: int
    bucket: Literal["0-30", "31-60", "61-90", "90+"]
    quantity: float
    value: float


class ProductionYieldRow(BaseModel):
    work_order_id: str
    work_order_number: str
    status: str
    planned_quantity: float
    produced_quantity: float
    rejected_quantity: float
    yield_percent: float


class FulfillmentRow(BaseModel):
    purchase_order_id: str
    purchase_order_number: str
    status: str
    ordered_value: float
    received_quantity: float
    ordered_quantity: float
    on_time: bool | None


class DowntimeRow(BaseModel):
    category: str
    reason: str
    events: int
    minutes: float
    availability_percent: float | None = None


class AnalyticsEnvelope(BaseModel):
    generated_at: str
    filters: dict
    summary: dict
    rows: list[dict]


class HealthResponse(BaseModel):
    status: str
    checks: dict = Field(default_factory=dict)
    version: str
