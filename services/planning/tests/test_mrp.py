from app.models import MrpRequest
from app.mrp import PlanningValidationError, run_mrp


def base_payload():
    return {
        "horizonDays": 14,
        "items": [
            {
                "itemId": "fin",
                "sku": "FIN-1",
                "onHand": 5,
                "reorderPoint": 10,
                "safetyStock": 5,
                "leadTimeDays": 2,
                "unitCost": 20,
            },
            {
                "itemId": "raw",
                "sku": "RAW-1",
                "onHand": 10,
                "reorderPoint": 50,
                "safetyStock": 20,
                "leadTimeDays": 5,
                "unitCost": 2,
            },
        ],
        "demands": [{"itemId": "fin", "quantity": 10, "dueInDays": 3}],
        "openSupply": [],
        "boms": [
            {
                "parentItemId": "fin",
                "outputQty": 1,
                "components": [{"itemId": "raw", "quantity": 4, "scrapPercent": 0}],
            }
        ],
        "capacity": [],
    }


def test_bom_explosion_creates_component_demand():
    result = run_mrp(MrpRequest.model_validate(base_payload()))
    raw = next(item for item in result.items if item.itemId == "raw")
    assert raw.grossRequirement == 40
    assert raw.plannedReceipts > 0
    assert any(order.itemId == "raw" for order in result.plannedOrders)


def test_finished_good_is_replenished_when_below_policy():
    result = run_mrp(MrpRequest.model_validate(base_payload()))
    fin = next(item for item in result.items if item.itemId == "fin")
    assert fin.grossRequirement == 10
    assert fin.recommendedOrderQty == 0
    assert any(order.itemId == "fin" for order in result.plannedOrders)


def test_scrap_increases_component_requirement():
    payload = base_payload()
    payload["boms"][0]["components"][0]["scrapPercent"] = 10
    result = run_mrp(MrpRequest.model_validate(payload))
    raw = next(item for item in result.items if item.itemId == "raw")
    assert raw.grossRequirement == 44


def test_lead_time_shortage_is_reported():
    payload = base_payload()
    payload["items"][0]["leadTimeDays"] = 20
    result = run_mrp(MrpRequest.model_validate(payload))
    assert result.summary.shortageCount >= 1
    assert result.shortages[0].severity == "HIGH"


def test_capacity_overload_is_not_smoothed():
    payload = base_payload()
    payload["capacity"] = [
        {"weekStart": "2026-12-07", "availableHours": 100, "requiredHours": 130}
    ]
    result = run_mrp(MrpRequest.model_validate(payload))
    assert result.capacity[0].overloaded is True
    assert result.capacity[0].overtimeHours == 30
    assert result.summary.overloadedWeeks == 1


def test_bom_cycle_is_rejected():
    payload = base_payload()
    payload["boms"] = [
        {
            "parentItemId": "fin",
            "outputQty": 1,
            "components": [{"itemId": "raw", "quantity": 1, "scrapPercent": 0}],
        },
        {
            "parentItemId": "raw",
            "outputQty": 1,
            "components": [{"itemId": "fin", "quantity": 1, "scrapPercent": 0}],
        },
    ]
    try:
        run_mrp(MrpRequest.model_validate(payload))
    except PlanningValidationError as exc:
        assert "cycle" in str(exc).lower()
    else:
        raise AssertionError("Expected a BOM cycle error")


def test_explainability_fields_are_present():
    result = run_mrp(MrpRequest.model_validate(base_payload()))
    assert len(result.assumptions) >= 5
    assert result.items[0].forecast.method.startswith("Baseline")
    assert result.summary.totalItems == 2
