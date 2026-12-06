from __future__ import annotations

import hmac
import json
import logging
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from psycopg_pool import AsyncConnectionPool

from .config import get_settings
from .models import HealthResponse
from .repository import PostgresAnalyticsRepository

settings = get_settings()
logging.basicConfig(
    level=settings.log_level,
    format='{"time":"%(asctime)s","level":"%(levelname)s","service":"supplysphere-analytics","message":"%(message)s"}',
)
logger = logging.getLogger(__name__)

pool: AsyncConnectionPool | None = None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global pool
    if settings.connection_string:
        try:
            pool = AsyncConnectionPool(
                conninfo=settings.connection_string,
                min_size=1,
                max_size=5,
                open=False,
                kwargs={"options": "-c statement_timeout=15000"},
            )
            await pool.open(wait=False)
            logger.info("analytics database pool initialised")
        except Exception as exc:  # noqa: BLE001
            logger.error(json.dumps({"message": "failed to initialise analytics pool", "error": str(exc)}))
            pool = None
    else:
        logger.warning("ANALYTICS_DATABASE_URL is not set; analytics endpoints will return 503")
    yield
    if pool is not None:
        await pool.close()


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description=(
        "Read-only operational analytics for SupplySphere: supplier performance, "
        "inventory aging, production yield, order fulfilment and downtime."
    ),
    lifespan=lifespan,
)


async def verify_service_token(x_service_token: str | None = Header(default=None)) -> None:
    if not settings.auth_enabled:
        return
    if not x_service_token or not hmac.compare_digest(x_service_token, settings.python_service_token):
        raise HTTPException(status_code=401, detail="Invalid internal service token")


async def get_repository() -> PostgresAnalyticsRepository:
    if pool is None:
        raise HTTPException(status_code=503, detail="Analytics database is unavailable")
    return PostgresAnalyticsRepository(pool)


@app.middleware("http")
async def request_context(request: Request, call_next):
    request_id = request.headers.get("x-request-id") or str(uuid4())
    request.state.request_id = request_id
    started = time.perf_counter()
    response = await call_next(request)
    response.headers["x-request-id"] = request_id
    logger.info(
        json.dumps(
            {
                "requestId": request_id,
                "method": request.method,
                "path": request.url.path,
                "status": response.status_code,
                "durationMs": round((time.perf_counter() - started) * 1000, 2),
            }
        )
    )
    return response


def _json_safe(value):
    """Pydantic validation errors can embed ValueError objects in ``ctx``."""
    if isinstance(value, BaseException):
        return str(value)
    if isinstance(value, dict):
        return {key: _json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(item) for item in value]
    return value


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    return JSONResponse(
        status_code=422,
        content={
            "error": {
                "code": "VALIDATION_ERROR",
                "message": "Request validation failed",
                "details": _json_safe(exc.errors()),
                "requestId": getattr(request.state, "request_id", None),
            }
        },
    )


@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    code = {
        401: "UNAUTHORIZED",
        404: "NOT_FOUND",
        422: "VALIDATION_ERROR",
        503: "ANALYTICS_UNAVAILABLE",
    }.get(exc.status_code, "REQUEST_ERROR")
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "error": {
                "code": code,
                "message": str(exc.detail),
                "requestId": getattr(request.state, "request_id", None),
            }
        },
    )


def envelope(filters: dict[str, Any], summary: dict[str, Any], rows: list[dict[str, Any]]) -> dict:
    return {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "filters": filters,
        "summary": summary,
        "rows": rows,
    }


async def run_query(callable, *args):
    try:
        return await callable(*args)
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        logger.exception("analytics query failed: %s", exc)
        raise HTTPException(status_code=503, detail="Analytics query failed") from exc


@app.get("/health/live")
def health_live() -> HealthResponse:
    return HealthResponse(
        status="alive",
        checks={},
        version=settings.app_version,
    )


@app.get("/health/ready")
async def health_ready() -> HealthResponse:
    if pool is None:
        return JSONResponse(
            status_code=503,
            content=HealthResponse(
                status="not_ready",
                checks={"database": False},
                version=settings.app_version,
            ).model_dump(),
        )
    try:
        repository = PostgresAnalyticsRepository(pool)
        await repository.ping()
    except Exception:  # noqa: BLE001
        return JSONResponse(
            status_code=503,
            content=HealthResponse(
                status="not_ready",
                checks={"database": False},
                version=settings.app_version,
            ).model_dump(),
        )
    return HealthResponse(
        status="ready",
        checks={"database": True},
        version=settings.app_version,
    )


@app.get(
    "/api/v1/analytics/supplier-performance",
    dependencies=[Depends(verify_service_token)],
)
async def supplier_performance(
    days: int = Query(default=30, ge=1, le=365),
    plantId: str | None = Query(default=None),
    repo: PostgresAnalyticsRepository = Depends(get_repository),
):
    rows = await run_query(repo.supplier_performance, days, plantId)
    avg_score = round(sum(row["score"] for row in rows) / len(rows), 2) if rows else 0
    return envelope(
        {"days": days, "plantId": plantId},
        {
            "supplierCount": len(rows),
            "averageScore": avg_score,
            "totalSpend": round(sum(row["spend"] for row in rows), 2),
        },
        rows,
    )


@app.get(
    "/api/v1/analytics/inventory-aging",
    dependencies=[Depends(verify_service_token)],
)
async def inventory_aging(
    days: int = Query(default=90, ge=1, le=3650),
    plantId: str | None = Query(default=None),
    repo: PostgresAnalyticsRepository = Depends(get_repository),
):
    rows = await run_query(repo.inventory_aging, days, plantId)
    buckets = {"0-30": 0.0, "31-60": 0.0, "61-90": 0.0, "90+": 0.0}
    quantities = {key: 0.0 for key in buckets}
    for row in rows:
        buckets[row["bucket"]] += row["value"]
        quantities[row["bucket"]] += row["quantity"]
    return envelope(
        {"days": days, "plantId": plantId},
        {
            "totalValue": round(sum(buckets.values()), 2),
            "bucketValue": {key: round(value, 2) for key, value in buckets.items()},
            "bucketQuantity": {key: round(value, 3) for key, value in quantities.items()},
        },
        rows,
    )


@app.get(
    "/api/v1/analytics/production-yield",
    dependencies=[Depends(verify_service_token)],
)
async def production_yield(
    days: int = Query(default=30, ge=1, le=365),
    plantId: str | None = Query(default=None),
    repo: PostgresAnalyticsRepository = Depends(get_repository),
):
    rows = await run_query(repo.production_yield, days, plantId)
    total_planned = sum(row["planned_quantity"] for row in rows)
    total_produced = sum(row["produced_quantity"] for row in rows)
    total_rejected = sum(row["rejected_quantity"] for row in rows)
    yield_percent = round((total_produced / total_planned * 100) if total_planned else 0, 2)
    return envelope(
        {"days": days, "plantId": plantId},
        {
            "workOrders": len(rows),
            "totalPlanned": round(total_planned, 3),
            "totalProduced": round(total_produced, 3),
            "totalRejected": round(total_rejected, 3),
            "yieldPercent": yield_percent,
        },
        rows,
    )


@app.get(
    "/api/v1/analytics/order-fulfillment",
    dependencies=[Depends(verify_service_token)],
)
async def order_fulfillment(
    days: int = Query(default=30, ge=1, le=365),
    plantId: str | None = Query(default=None),
    repo: PostgresAnalyticsRepository = Depends(get_repository),
):
    rows = await run_query(repo.order_fulfillment, days, plantId)
    measured = [row for row in rows if row["on_time"] is not None]
    on_time = [row for row in measured if row["on_time"]]
    ordered = sum(row["ordered_quantity"] for row in rows)
    received = sum(row["received_quantity"] for row in rows)
    return envelope(
        {"days": days, "plantId": plantId},
        {
            "purchaseOrders": len(rows),
            "onTimeDeliveryPercent": round(len(on_time) / len(measured) * 100, 2) if measured else None,
            "fulfillmentPercent": round(received / ordered * 100, 2) if ordered else 0,
            "orderedQuantity": round(ordered, 3),
            "receivedQuantity": round(received, 3),
        },
        rows,
    )


@app.get(
    "/api/v1/analytics/downtime",
    dependencies=[Depends(verify_service_token)],
)
async def downtime(
    days: int = Query(default=30, ge=1, le=365),
    plantId: str | None = Query(default=None),
    repo: PostgresAnalyticsRepository = Depends(get_repository),
):
    rows = await run_query(repo.downtime, days, plantId)
    minutes = sum(row["minutes"] for row in rows)
    availability = max(0.0, 100 - (minutes / (days * 24 * 60) * 100))
    for row in rows:
        row["availabilityPercent"] = round(availability, 2)
    return envelope(
        {"days": days, "plantId": plantId},
        {
            "categories": len(rows),
            "totalMinutes": round(minutes, 2),
            "totalHours": round(minutes / 60, 2),
            "availabilityPercent": round(availability, 2),
        },
        rows,
    )
