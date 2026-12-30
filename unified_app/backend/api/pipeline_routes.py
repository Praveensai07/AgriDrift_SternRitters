"""Unified pipeline FastAPI routes for Model 1 (WeedyRice-UNet-v1), Model 2 (SprayPlanner-RF), and run artifacts."""

from __future__ import annotations

import io
import json
import logging
import math
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field

from model_runtime import MODEL_DIR, load_model, predict_outputs
from simulation.cell_controller import compute_cell_control_plan
from spray_planner.config import CLASSIFIER_PATH, REGRESSOR_PATH
from spray_planner.predict import predict_spray_plan

logger = logging.getLogger("agridrift.pipeline")

router = APIRouter()

BACKEND_ROOT = Path(__file__).resolve().parent.parent
RUNS_DIR = BACKEND_ROOT / "runs"
CHECKPOINT_PATH = MODEL_DIR / "weights" / "weedy_rice_unet_v1.pth"
MAX_UPLOAD_BYTES = 25 * 1024 * 1024
MAX_IMAGE_PIXELS = 30_000_000
ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".tif", ".tiff"}
FIXED_TANK_CAPACITY_L = 16.0
ALLOWED_ARTIFACTS = {
    "weedy_rice_mask.png",
    "weedy_rice_density_grid.png",
    "spray_map.png",
    "spray_grid.csv",
    "spray_plan.json",
    "results.json",
}

Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
RUNS_DIR.mkdir(parents=True, exist_ok=True)

# Load Model 1 once at startup with safe status tracking
MODEL = None
DEVICE = None
MODEL_CONFIG: dict[str, Any] | None = None
MODEL_1_ERROR: str | None = None

try:
    if not CHECKPOINT_PATH.is_file():
        raise FileNotFoundError(f"Model checkpoint is missing: {CHECKPOINT_PATH}")
    MODEL, DEVICE, MODEL_CONFIG = load_model(CHECKPOINT_PATH)
    logger.info("Loaded Model 1 (%s) on %s from %s", MODEL_CONFIG["model_id"], DEVICE, CHECKPOINT_PATH)
except Exception as exc:  # pragma: no cover - surfaced via /health
    MODEL_1_ERROR = str(exc)
    logger.exception("Failed to load Model 1 at startup: %s", exc)


def get_pipeline_health() -> dict[str, Any]:
    model_2_loaded = CLASSIFIER_PATH.is_file() and REGRESSOR_PATH.is_file()
    return {
        "model_1": {
            "id": "WeedyRice-UNet-v1",
            "loaded": MODEL is not None,
            "device": str(DEVICE) if DEVICE is not None else None,
            "checkpoint": str(CHECKPOINT_PATH),
            "error": MODEL_1_ERROR,
        },
        "model_2": {
            "id": "AgriDrift-SprayPlanner-RF-v1",
            "loaded": model_2_loaded,
            "classifier_path": str(CLASSIFIER_PATH),
            "regressor_path": str(REGRESSOR_PATH),
            "fixed_tank_capacity_l": FIXED_TANK_CAPACITY_L,
        },
    }


def _is_valid_run_id(run_id: str) -> bool:
    return len(run_id) == 32 and all(ch in "0123456789abcdef" for ch in run_id)


class SprayPlanRequest(BaseModel):
    run_id: str = Field(..., description="32-char hex run_id produced by Model 1")
    prescribed_pesticide_l: float = Field(..., description="Prescribed pesticide per acre in liters (>= 0)")
    available_pesticide_l: float = Field(..., description="Available pesticide in the fixed 16 L tank (0 to 16)")


class CellControlPlanRequest(BaseModel):
    run_id: str | None = Field(default=None, description="Optional 32-char hex run_id")
    wind_speed: float = Field(default=4.0, ge=0.0, le=30.0)
    wind_direction: float = Field(default=90.0)
    drone_height: float = Field(default=3.0, ge=0.5, le=20.0)
    drone_speed: float = Field(default=3.5, ge=0.0, le=20.0)
    humidity: float = Field(default=55.0, ge=5.0, le=100.0)
    nozzle_type: str = Field(default="flat_fan_11002")
    crop_type: str = Field(default="paddy")
    growth_stage: str = Field(default="flowering")
    baseline_pressure: float | None = Field(default=None)


@router.post("/api/cell-control-plan")
def cell_control_plan(req: CellControlPlanRequest):
    try:
        run_dir: Path | None = None
        if req.run_id and _is_valid_run_id(req.run_id.strip()):
            candidate = RUNS_DIR / req.run_id.strip()
            if candidate.is_dir():
                run_dir = candidate

        return compute_cell_control_plan(
            run_dir=run_dir,
            wind_speed=req.wind_speed,
            wind_direction=req.wind_direction,
            drone_height=req.drone_height,
            drone_speed=req.drone_speed,
            humidity=req.humidity,
            nozzle_type=req.nozzle_type,
            crop_type=req.crop_type,
            growth_stage=req.growth_stage,
            baseline_pressure=req.baseline_pressure,
        )
    except Exception as exc:
        logger.exception("Cell control plan failed")
        return JSONResponse(status_code=500, content={"error": f"Cell control plan error: {exc}"})


@router.post("/api/predict")
async def predict_weedy_rice(image: UploadFile = File(...)):
    if MODEL is None or MODEL_CONFIG is None or DEVICE is None:
        return JSONResponse(
            status_code=503,
            content={"error": f"Model 1 is not loaded: {MODEL_1_ERROR or 'unknown error'}"},
        )

    filename = image.filename or ""
    if not filename:
        return JSONResponse(status_code=400, content={"error": "Choose an image to analyze."})
    suffix = Path(filename).suffix.lower()
    if suffix not in ALLOWED_EXTENSIONS:
        return JSONResponse(status_code=400, content={"error": "Upload a JPG, PNG, or TIFF image."})

    try:
        payload = await image.read(MAX_UPLOAD_BYTES + 1)
    except Exception as exc:
        return JSONResponse(status_code=400, content={"error": f"Failed to read uploaded image: {exc}"})

    if len(payload) > MAX_UPLOAD_BYTES:
        return JSONResponse(
            status_code=413,
            content={"error": "Image is larger than the 25 MB upload limit."},
        )

    try:
        with Image.open(io.BytesIO(payload)) as check:
            check.verify()
        with Image.open(io.BytesIO(payload)) as source:
            original = source.convert("RGB")
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
        return JSONResponse(
            status_code=400,
            content={"error": "The uploaded file could not be read as a supported image."},
        )

    try:
        run_id = uuid.uuid4().hex
        out_dir = RUNS_DIR / run_id
        out_dir.mkdir(parents=True, exist_ok=False)
        result = predict_outputs(MODEL, original, MODEL_CONFIG, DEVICE, out_dir)
        result["run_id"] = run_id
        result["input_filename"] = Path(filename).name
        result["created_at_utc"] = datetime.now(timezone.utc).isoformat()
        result["artifacts"] = {
            name: f"/runs/{run_id}/{path.name}" for name, path in result["artifacts"].items()
        }
        (out_dir / "results.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
        return result
    except Exception as exc:
        logger.exception("Model 1 prediction failed")
        return JSONResponse(status_code=500, content={"error": f"Model 1 prediction error: {exc}"})


@router.post("/api/spray-plan")
def create_spray_plan(req: SprayPlanRequest):
    run_id = str(req.run_id or "").strip()
    if not _is_valid_run_id(run_id):
        return JSONResponse(status_code=400, content={"error": "Invalid run_id. Run Model 1 first."})

    run_dir = RUNS_DIR / run_id
    if not run_dir.is_dir() or not (run_dir / "weedy_rice_mask.png").is_file():
        return JSONResponse(
            status_code=404,
            content={"error": "Model 1 outputs not found for this run_id."},
        )

    prescribed_pesticide_l = float(req.prescribed_pesticide_l)
    available_pesticide_l = float(req.available_pesticide_l)

    if not math.isfinite(prescribed_pesticide_l) or prescribed_pesticide_l < 0:
        return JSONResponse(
            status_code=400,
            content={"error": "Prescribed pesticide per acre must be a valid number greater than or equal to 0."},
        )
    if not math.isfinite(available_pesticide_l) or not 0 <= available_pesticide_l <= FIXED_TANK_CAPACITY_L:
        return JSONResponse(
            status_code=400,
            content={"error": "Available pesticide in tank must be a valid number from 0 to 16 L."},
        )

    effective_budget_l = min(available_pesticide_l, prescribed_pesticide_l)

    try:
        summary = predict_spray_plan(
            run_dir=run_dir,
            tank_capacity_l=FIXED_TANK_CAPACITY_L,
            available_pesticide_l=effective_budget_l,
            output_dir=run_dir,
        )
    except Exception as exc:
        logger.exception("Spray planner failed")
        return JSONResponse(status_code=500, content={"error": f"Spray planner error: {exc}"})

    summary["run_id"] = run_id
    summary["prescribed_pesticide_l"] = prescribed_pesticide_l
    summary["available_pesticide_l"] = available_pesticide_l
    summary["effective_budget_l"] = effective_budget_l
    summary["remaining_in_tank_l"] = round(
        max(0.0, available_pesticide_l - summary["total_allocated_pesticide_l"]),
        4,
    )
    summary["download_urls"] = {
        "spray_map_png": f"/runs/{run_id}/spray_map.png",
        "spray_grid_csv": f"/runs/{run_id}/spray_grid.csv",
        "spray_plan_json": f"/runs/{run_id}/spray_plan.json",
    }
    # Persist enriched summary so page refreshes & simulator reads include all fields
    try:
        (run_dir / "spray_plan.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    except Exception:
        logger.warning("Failed to rewrite enriched spray_plan.json for %s", run_id)

    return summary


@router.get("/api/runs")
def list_runs():
    items: list[dict[str, Any]] = []
    if not RUNS_DIR.is_dir():
        return {"runs": []}

    for entry in RUNS_DIR.iterdir():
        if not entry.is_dir() or not _is_valid_run_id(entry.name):
            continue
        results_path = entry / "results.json"
        if not results_path.is_file():
            continue
        try:
            data = json.loads(results_path.read_text(encoding="utf-8"))
        except Exception:
            continue

        spray_path = entry / "spray_plan.json"
        has_spray_plan = spray_path.is_file()
        spray_summary: dict[str, Any] | None = None
        if has_spray_plan:
            try:
                sp = json.loads(spray_path.read_text(encoding="utf-8"))
                spray_summary = {
                    "effective_budget_l": sp.get("effective_budget_l", sp.get("available_pesticide_l")),
                    "total_allocated_pesticide_l": sp.get("total_allocated_pesticide_l"),
                    "remaining_in_tank_l": sp.get("remaining_in_tank_l", sp.get("remaining_pesticide_l")),
                    "budget_constrained": sp.get("budget_constrained", False),
                    "zone_counts": sp.get("zone_counts", {}),
                }
            except Exception:
                spray_summary = None

        run_id = entry.name
        items.append({
            "run_id": run_id,
            "input_filename": data.get("input_filename", "unknown"),
            "created_at_utc": data.get("created_at_utc", ""),
            "image_width": data.get("image_width"),
            "image_height": data.get("image_height"),
            "predicted_weedy_rice_pixel_percentage": data.get("predicted_weedy_rice_pixel_percentage", 0.0),
            "has_spray_plan": has_spray_plan,
            "spray_summary": spray_summary,
            "artifacts": {
                "mask": f"/runs/{run_id}/weedy_rice_mask.png",
                "density_grid": f"/runs/{run_id}/weedy_rice_density_grid.png",
                "results_json": f"/runs/{run_id}/results.json",
                "spray_map_png": f"/runs/{run_id}/spray_map.png" if has_spray_plan else None,
                "spray_grid_csv": f"/runs/{run_id}/spray_grid.csv" if has_spray_plan else None,
                "spray_plan_json": f"/runs/{run_id}/spray_plan.json" if has_spray_plan else None,
            },
        })

    items.sort(key=lambda r: r.get("created_at_utc") or "", reverse=True)
    return {"runs": items[:25]}


@router.get("/runs/{run_id}/{filename}")
def get_run_artifact(run_id: str, filename: str):
    if not _is_valid_run_id(run_id) or filename not in ALLOWED_ARTIFACTS:
        return JSONResponse(status_code=404, content={"error": "Result not found."})
    file_path = RUNS_DIR / run_id / filename
    if not file_path.is_file():
        return JSONResponse(status_code=404, content={"error": "Result not found."})

    media_type = "application/octet-stream"
    if filename.endswith(".png"):
        media_type = "image/png"
    elif filename.endswith(".csv"):
        media_type = "text/csv"
    elif filename.endswith(".json"):
        media_type = "application/json"

    return FileResponse(file_path, media_type=media_type, filename=filename)
