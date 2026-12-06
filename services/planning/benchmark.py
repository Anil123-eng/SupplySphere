"""Small, reproducible MRP benchmark.

Run: python benchmark.py
It generates 2,000 items, 2,000 demands and 1,999 BOMs, then measures the
planning engine wall time. This is a correctness/performance smoke benchmark,
not a capacity plan for production hardware.
"""

from __future__ import annotations

import time

from app.models import MrpRequest
from app.mrp import run_mrp

COUNT = 2_000
payload = {
    "horizonDays": 30,
    "items": [
        {
            "itemId": f"item-{index}",
            "sku": f"SKU-{index}",
            "onHand": 100,
            "reorderPoint": 50,
            "safetyStock": 20,
            "leadTimeDays": 5,
            "unitCost": 1.0,
        }
        for index in range(COUNT)
    ],
    "demands": [
        {"itemId": f"item-{index}", "quantity": 10, "dueInDays": index % 30}
        for index in range(COUNT)
    ],
    "openSupply": [],
    "boms": [
        {
            "parentItemId": f"item-{index}",
            "outputQty": 1,
            "components": [
                {"itemId": f"item-{index + 1}", "quantity": 1, "scrapPercent": 2}
            ],
        }
        for index in range(COUNT - 1)
    ],
    "capacity": [],
}

started = time.perf_counter()
request = MrpRequest.model_validate(payload)
validated = time.perf_counter()
result = run_mrp(request)
finished = time.perf_counter()
print(
    {
        "items": COUNT,
        "validateSeconds": round(validated - started, 4),
        "planSeconds": round(finished - validated, 4),
        "totalSeconds": round(finished - started, 4),
        "plannedOrders": result.summary.plannedOrderCount,
        "shortages": result.summary.shortageCount,
    }
)
