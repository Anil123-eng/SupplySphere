from __future__ import annotations

import hmac
import json
import logging
import time
from pathlib import Path
from uuid import uuid4

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from .config import get_settings
from .models import MrpRequest, MrpResponse
from .mrp import PlanningValidationError, run_mrp

settings = get_settings()
logging.basicConfig(
    level=settings.log_level,
    format='{"time":"%(asctime)s","level":"%(levelname)s","service":"supplysphere-planning","message":"%(message)s"}',
)
logger = logging.getLogger(__name__)

app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description=(
        "Deterministic MRP, reorder-point, forecast baseline, capacity and shortage "
        "planning for SupplySphere. Read the assumptions in every response."
    ),
)


async def verify_service_token(x_service_token: str | None = Header(default=None)) -> None:
    if not settings.auth_enabled:
        return
    if not x_service_token or not hmac.compare_digest(x_service_token, settings.python_service_token):
        raise HTTPException(status_code=401, detail="Invalid internal service token")


@app.middleware("http")
async def request_context(request: Request, call_next):
    request_id = request.headers.get("x-request-id") or str(uuid4())
    request.state.request_id = request_id
    started = time.perf_counter()
    response = await call_next(request)
    duration_ms = (time.perf_counter() - started) * 1000
    response.headers["x-request-id"] = request_id
    logger.info(
        json.dumps(
            {
                "requestId": request_id,
                "method": request.method,
                "path": request.url.path,
                "status": response.status_code,
                "durationMs": round(duration_ms, 2),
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


@app.exception_handler(PlanningValidationError)
async def planning_exception_handler(request: Request, exc: PlanningValidationError):
    return JSONResponse(
        status_code=422,
        content={
            "error": {
                "code": "PLANNING_VALIDATION_ERROR",
                "message": str(exc),
                "details": exc.details,
                "requestId": getattr(request.state, "request_id", None),
            }
        },
    )


@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "error": {
                "code": "UNAUTHORIZED" if exc.status_code == 401 else "REQUEST_ERROR",
                "message": str(exc.detail),
                "requestId": getattr(request.state, "request_id", None),
            }
        },
    )


@app.get("/health")
@app.get("/health/live")
def health():
    return {
        "status": "alive",
        "service": "supplysphere-planning",
        "version": settings.app_version,
    }


@app.get("/health/ready")
def ready():
    return {
        "status": "ready",
        "checks": {"mrp_engine": True},
        "version": settings.app_version,
    }


@app.post(
    "/api/v1/mrp/run",
    response_model=MrpResponse,
    dependencies=[Depends(verify_service_token)],
)
def mrp_run(request: MrpRequest) -> MrpResponse:
    return run_mrp(request)


@app.get("/api/v1/mrp/sample", dependencies=[Depends(verify_service_token)])
def sample():
    sample_path = Path(__file__).resolve().parent.parent / "sample_input.json"
    with sample_path.open("r", encoding="utf-8") as handle:
        return json.load(handle)
