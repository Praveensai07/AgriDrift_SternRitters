"""
AgriDrift AI — Unified FastAPI Application Entry Point.

Serves:
- Model 1: WeedyRice-UNet-v1  (POST /api/predict)
- Model 2: SprayPlanner-RF    (POST /api/spray-plan)
- Run history & artifacts     (GET /api/runs, GET /runs/{run_id}/{filename})
- 3D Simulator Drift ML API   (/predict, /model/info, /nozzles, /safety-check, /simulation/*)
- Combined health endpoint    (GET /health)

Run locally:
    uvicorn main:app --host 127.0.0.1 --port 8000
"""

from __future__ import annotations

import logging
import os
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from api.pipeline_routes import router as pipeline_router
from api.routes import router as simulator_router

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("agridrift")

app = FastAPI(
    title="AgriDrift AI — Unified Precision Agriculture API",
    description=(
        "Unified FastAPI backend combining WeedyRice-UNet-v1 (Model 1), "
        "AgriDrift-SprayPlanner-RF-v1 (Model 2), and the AgriDrift 3D Spray Drift Simulator API. "
        "NOT a certified real-world pesticide controller."
    ),
    version="2.0.0",
)

raw_origins = os.getenv(
    "AGRIDRIFT_CORS_ORIGINS",
    "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173",
)
origins = [o.strip() for o in raw_origins.split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(Exception)
async def global_json_exception_handler(_request: Request, exc: Exception):
    logger.exception("Unhandled server error: %s", exc)
    return JSONResponse(status_code=500, content={"error": f"Internal server error: {exc}"})


app.include_router(simulator_router)
app.include_router(pipeline_router)

DIST_DIR = (Path(__file__).resolve().parent / "static_dist").resolve()


@app.get("/api")
def api_info():
    return {
        "name": "AgriDrift AI Unified API",
        "docs": "/docs",
        "health": "/health",
        "endpoints": {
            "model_1": "POST /api/predict",
            "model_2": "POST /api/spray-plan",
            "runs": "GET /api/runs",
            "artifacts": "GET /runs/{run_id}/{filename}",
            "drift_predict": "POST /predict",
            "drift_compare": "POST /simulation/compare",
        },
        "disclaimer": "Simulation / DEMO prototype only — no real drone actuator commands issued.",
    }


@app.get("/")
def root():
    index_file = DIST_DIR / "index.html"
    if index_file.is_file():
        return FileResponse(index_file)
    return api_info()


if DIST_DIR.is_dir():
    assets_dir = DIST_DIR / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}")
    async def spa_fallback(full_path: str):
        file_path = (DIST_DIR / full_path).resolve()
        if not file_path.is_relative_to(DIST_DIR):
            raise HTTPException(status_code=404, detail="Not found")
        if file_path.is_file():
            return FileResponse(file_path)
        return FileResponse(DIST_DIR / "index.html")