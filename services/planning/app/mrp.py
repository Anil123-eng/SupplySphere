"""Explainable material requirements planning.

The engine uses a daily bucket model. It is intentionally finite and
deterministic: the same payload always produces the same plan. It does not
write to the database; the Express API remains the system of record and can
persist accepted planned orders.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timezone
from uuid import uuid4

from .models import (
    CapacityResult,
    Forecast,
    ItemPlan,
    MrpRequest,
    MrpResponse,
    MrpSummary,
    PlannedOrder,
    Shortage,
)


class PlanningValidationError(ValueError):
    def __init__(self, message: str, details: list[dict] | None = None):
        super().__init__(message)
        self.details = details or []


def _round(value: float, places: int = 6) -> float:
    return round(float(value) + 0.0, places)


def _detect_cycle(bom_map: dict[str, list], item_id: str, path: tuple[str, ...]) -> None:
    if item_id in path:
        raise PlanningValidationError(
            "BOM cycle detected",
            [{"itemId": item_id, "path": [*path, item_id]}],
        )
    bom = bom_map.get(item_id)
    if not bom:
        return
    for component in bom.components:
        _detect_cycle(bom_map, component.itemId, (*path, item_id))


def run_mrp(request: MrpRequest) -> MrpResponse:
    items = {item.itemId: item for item in request.items}
    bom_map = {bom.parentItemId: bom for bom in request.boms}
    for bom in request.boms:
        _detect_cycle(bom_map, bom.parentItemId, ())

    gross: dict[str, list[tuple[int, float]]] = defaultdict(list)
    warnings: list[str] = []
    own_demand: dict[str, float] = defaultdict(float)

    def explode(item_id: str, quantity: float, due_day: int, path: tuple[str, ...]) -> None:
        if item_id in path:
            raise PlanningValidationError(
                "BOM cycle detected during demand explosion",
                [{"itemId": item_id, "path": [*path, item_id]}],
            )
        gross[item_id].append((due_day, quantity))
        bom = bom_map.get(item_id)
        if not bom:
            return
        factor = quantity / bom.outputQty
        for component in bom.components:
            component_qty = component.quantity * factor * (1 + component.scrapPercent / 100)
            explode(component.itemId, component_qty, due_day, (*path, item_id))

    for demand in request.demands:
        own_demand[demand.itemId] += demand.quantity
        explode(demand.itemId, demand.quantity, demand.dueInDays, ())

    supply: dict[str, list[tuple[int, float]]] = defaultdict(list)
    for open_supply in request.openSupply:
        supply[open_supply.itemId].append((open_supply.expectedInDays, open_supply.quantity))

    planned_orders: list[PlannedOrder] = []
    shortages: list[Shortage] = []
    item_plans: list[ItemPlan] = []

    for item in request.items:
        demand_events: dict[int, float] = defaultdict(float)
        for day, qty in gross.get(item.itemId, []):
            demand_events[day] += qty
        supply_events: dict[int, float] = defaultdict(float)
        for day, qty in supply.get(item.itemId, []):
            supply_events[day] += qty

        projected = item.onHand
        planned_value = 0.0
        total_supply = sum(qty for _, qty in supply.get(item.itemId, []))
        demanded = sum(demand_events.values())
        total_planned = 0.0

        for day in range(request.horizonDays + 1):
            projected += supply_events.get(day, 0.0)
            day_demand = demand_events.get(day, 0.0)
            projected -= day_demand
            if day_demand > 0 and projected < item.safetyStock:
                shortfall_to_policy = item.reorderPoint + item.safetyStock - projected
                order_qty = max(shortfall_to_policy, day_demand - max(projected, 0.0))
                if order_qty <= 0:
                    continue
                release_day = day - item.leadTimeDays
                planned_orders.append(
                    PlannedOrder(
                        itemId=item.itemId,
                        sku=item.sku,
                        quantity=_round(order_qty),
                        releaseInDays=max(release_day, 0),
                        dueInDays=day,
                        expectedCost=_round(order_qty * item.unitCost, 2),
                        reason=(
                            "Safety stock breach"
                            if projected >= 0
                            else "Unmet demand after projected supply"
                        ),
                    )
                )
                projected += order_qty
                total_planned += order_qty
                planned_value += order_qty * item.unitCost
                if release_day < 0:
                    shortages.append(
                        Shortage(
                            itemId=item.itemId,
                            sku=item.sku,
                            day=day,
                            quantity=_round(order_qty),
                            reason=(
                                f"Order must be released {abs(release_day)} day(s) before the planning "
                                "horizon to respect supplier lead time"
                            ),
                            severity="HIGH",
                        )
                    )

        total_demand = sum(demand_events.values())
        avg_daily = total_demand / request.horizonDays if request.horizonDays else 0.0
        forecast_days = min(30, request.horizonDays)
        forecast = Forecast(
            method="Baseline: average daily demand from the supplied demand signal",
            horizonDays=forecast_days,
            forecastQuantity=_round(avg_daily * forecast_days),
            averageDailyDemand=_round(avg_daily),
        )

        recommended = max(0.0, item.reorderPoint + item.safetyStock - projected)
        if total_demand == 0 and item.onHand <= item.reorderPoint:
            warnings.append(
                f"{item.sku} has no demand in the horizon but is at or below its reorder point."
            )
        if total_supply == 0 and total_demand > 0:
            warnings.append(f"{item.sku} has demand but no open supply.")
        item_plans.append(
            ItemPlan(
                itemId=item.itemId,
                sku=item.sku,
                onHand=_round(item.onHand),
                safetyStock=_round(item.safetyStock),
                reorderPoint=_round(item.reorderPoint),
                grossRequirement=_round(total_demand),
                openSupply=_round(total_supply),
                plannedReceipts=_round(total_planned),
                projectedOnHand=_round(projected),
                recommendedOrderQty=_round(recommended),
                forecast=forecast,
            )
        )

    capacity: list[CapacityResult] = []
    for week in request.capacity:
        utilization = (
            (week.requiredHours / week.availableHours) * 100 if week.availableHours > 0 else 100.0
        )
        capacity.append(
            CapacityResult(
                weekStart=week.weekStart,
                availableHours=week.availableHours,
                requiredHours=week.requiredHours,
                utilizationPercent=_round(utilization, 2),
                overloaded=week.requiredHours > week.availableHours,
                overtimeHours=_round(max(0.0, week.requiredHours - week.availableHours), 2),
            )
        )
    overloaded = sum(1 for week in capacity if week.overloaded)

    assumptions = [
        "Planning uses daily buckets and a fixed demand horizon supplied by the caller.",
        "Demands are due at the start of their due day; supply arrives at the start of its day.",
        "BOM scrap is applied multiplicatively to each component quantity.",
        "Planned orders are receipts on the need day, ignoring lot-sizing and minimum order quantities.",
        "Supplier lead time is fixed; a negative release date is reported as an expedite shortage.",
        "Capacity limits are reported and never silently smoothed by the engine.",
        "The forecast is a deterministic baseline average, not a statistical forecast.",
    ]

    summary = MrpSummary(
        totalItems=len(request.items),
        totalGrossRequirement=_round(sum(plan.grossRequirement for plan in item_plans)),
        plannedOrderCount=len(planned_orders),
        plannedOrderValue=_round(sum(order.expectedCost for order in planned_orders), 2),
        shortageCount=len(shortages),
        overloadedWeeks=overloaded,
    )

    return MrpResponse(
        runId=str(uuid4()),
        generatedAt=datetime.now(timezone.utc),
        horizonDays=request.horizonDays,
        summary=summary,
        items=item_plans,
        plannedOrders=planned_orders,
        shortages=shortages,
        capacity=capacity,
        assumptions=assumptions,
        warnings=warnings,
    )
