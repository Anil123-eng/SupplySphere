import os

from fastapi.testclient import TestClient

os.environ["PYTHON_SERVICE_TOKEN"] = "test-token"

from app.main import app  # noqa: E402

client = TestClient(app)
HEADERS = {"x-service-token": "test-token"}


def payload():
    return {
        "horizonDays": 10,
        "items": [
            {
                "itemId": "a",
                "sku": "A",
                "onHand": 0,
                "reorderPoint": 10,
                "safetyStock": 5,
                "leadTimeDays": 3,
                "unitCost": 1,
            }
        ],
        "demands": [{"itemId": "a", "quantity": 20, "dueInDays": 2}],
        "openSupply": [],
        "boms": [],
        "capacity": [],
    }


def test_health_is_public():
    response = client.get("/health/ready")
    assert response.status_code == 200
    assert response.json()["status"] == "ready"


def test_requires_internal_token():
    response = client.post("/api/v1/mrp/run", json=payload())
    assert response.status_code == 401


def test_mrp_success():
    response = client.post("/api/v1/mrp/run", json=payload(), headers=HEADERS)
    assert response.status_code == 200
    body = response.json()
    assert body["summary"]["totalItems"] == 1
    assert "assumptions" in body


def test_validation_error_has_consistent_shape():
    response = client.post(
        "/api/v1/mrp/run",
        json={**payload(), "horizonDays": 0},
        headers=HEADERS,
    )
    assert response.status_code == 422
    body = response.json()
    assert body["error"]["code"] == "VALIDATION_ERROR"
    assert body["error"]["requestId"]


def test_unknown_demand_item_is_rejected():
    bad = payload()
    bad["demands"][0]["itemId"] = "missing"
    response = client.post("/api/v1/mrp/run", json=bad, headers=HEADERS)
    assert response.status_code == 422
    assert "unknown item" in response.text


def test_sample_endpoint():
    response = client.get("/api/v1/mrp/sample", headers=HEADERS)
    assert response.status_code == 200
    assert response.json()["horizonDays"] == 14
