from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator


class ItemInput(BaseModel):
    itemId: str = Field(min_length=1, max_length=100)
    sku: str = Field(min_length=1, max_length=80)
    onHand: float = Field(ge=0)
    reorderPoint: float = Field(ge=0)
    safetyStock: float = Field(ge=0)
    leadTimeDays: int = Field(ge=0, le=365)
    unitCost: float = Field(ge=0)


class DemandInput(BaseModel):
    itemId: str = Field(min_length=1, max_length=100)
    quantity: float = Field(gt=0)
    dueInDays: int = Field(ge=0, le=365)


class SupplyInput(BaseModel):
    itemId: str = Field(min_length=1, max_length=100)
    quantity: float = Field(gt=0)
    expectedInDays: int = Field(ge=0, le=365)


class BomComponentInput(BaseModel):
    itemId: str = Field(min_length=1, max_length=100)
    quantity: float = Field(gt=0)
    scrapPercent: float = Field(default=0, ge=0, lt=100)


class BomInput(BaseModel):
    parentItemId: str = Field(min_length=1, max_length=100)
    outputQty: float = Field(gt=0)
    components: list[BomComponentInput] = Field(min_length=1, max_length=500)


class CapacityWeekInput(BaseModel):
    weekStart: str = Field(min_length=8, max_length=40)
    availableHours: float = Field(ge=0)
    requiredHours: float = Field(ge=0)


class MrpRequest(BaseModel):
    horizonDays: int = Field(default=30, ge=1, le=365)
    items: list[ItemInput] = Field(min_length=1, max_length=10_000)
    demands: list[DemandInput] = Field(default_factory=list, max_length=20_000)
    openSupply: list[SupplyInput] = Field(default_factory=list, max_length=20_000)
    boms: list[BomInput] = Field(default_factory=list, max_length=5_000)
    capacity: list[CapacityWeekInput] = Field(default_factory=list, max_length=200)

    @field_validator("items")
    @classmethod
    def validate_unique_item_ids(cls, items: list[ItemInput]) -> list[ItemInput]:
        ids = [item.itemId for item in items]
        if len(ids) != len(set(ids)):
            raise ValueError("itemId values must be unique")
        return items

    @model_validator(mode="after")
    def validate_events_within_horizon(self) -> "MrpRequest":
        known = {item.itemId for item in self.items}
        for demand in self.demands:
            if demand.itemId not in known:
                raise ValueError(f"Demand references unknown item {demand.itemId}")
            if demand.dueInDays > self.horizonDays:
                raise ValueError(f"Demand dueInDays {demand.dueInDays} exceeds horizon {self.horizonDays}")
        for supply in self.openSupply:
            if supply.itemId not in known:
                raise ValueError(f"Supply references unknown item {supply.itemId}")
            if supply.expectedInDays > self.horizonDays:
                raise ValueError(
                    f"Supply expectedInDays {supply.expectedInDays} exceeds horizon {self.horizonDays}"
                )
        for bom in self.boms:
            if bom.parentItemId not in known:
                raise ValueError(f"BOM references unknown parent {bom.parentItemId}")
            for component in bom.components:
                if component.itemId not in known:
                    raise ValueError(f"BOM references unknown component {component.itemId}")
        parents = [bom.parentItemId for bom in self.boms]
        if len(parents) != len(set(parents)):
            raise ValueError("Only one active BOM per parent item is allowed")
        return self


class PlannedOrder(BaseModel):
    itemId: str
    sku: str
    quantity: float
    uom: str = "BASE"
    releaseInDays: int
    dueInDays: int
    expectedCost: float
    reason: str


class Shortage(BaseModel):
    itemId: str
    sku: str
    day: int
    quantity: float
    reason: str
    severity: Literal["HIGH", "MEDIUM"]


class Forecast(BaseModel):
    method: str
    horizonDays: int
    forecastQuantity: float
    averageDailyDemand: float


class ItemPlan(BaseModel):
    itemId: str
    sku: str
    onHand: float
    safetyStock: float
    reorderPoint: float
    grossRequirement: float
    openSupply: float
    plannedReceipts: float
    projectedOnHand: float
    recommendedOrderQty: float
    forecast: Forecast


class CapacityResult(BaseModel):
    weekStart: str
    availableHours: float
    requiredHours: float
    utilizationPercent: float
    overloaded: bool
    overtimeHours: float


class MrpSummary(BaseModel):
    totalItems: int
    totalGrossRequirement: float
    plannedOrderCount: int
    plannedOrderValue: float
    shortageCount: int
    overloadedWeeks: int


class MrpResponse(BaseModel):
    runId: str
    generatedAt: datetime
    horizonDays: int
    summary: MrpSummary
    items: list[ItemPlan]
    plannedOrders: list[PlannedOrder]
    shortages: list[Shortage]
    capacity: list[CapacityResult]
    assumptions: list[str]
    warnings: list[str]
