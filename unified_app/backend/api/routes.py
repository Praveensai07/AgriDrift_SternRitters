"""FastAPI route definitions for AgriDrift AI."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from api.schemas import (
    PredictionRequest,
    SafetyCheckRequest,
    SimulationConfigRequest,
    CompareRequest,
)
from api.state import SimulationStateStore
from ml.predict import SprayPredictor
from safety.validation import SafetyConfig, validate_spray_command
from simulation.spray_physics import NOZZLE_CATALOG, CROP_CATALOG, GROWTH_STAGES
from simulation.deposition import compare_conventional_vs_agridrift

router = APIRouter()
predictor = SprayPredictor()
state_store = SimulationStateStore()


from api.pipeline_routes import get_pipeline_health


@router.get("/health")
def health_check():
    pipeline = get_pipeline_health()
    all_loaded = (
        pipeline["model_1"]["loaded"]
        and pipeline["model_2"]["loaded"]
        and predictor.model_loaded
    )
    return {
        "status": "ok" if all_loaded else "degraded",
        "service": "AgriDrift AI Unified Backend",
        "model_loaded": predictor.model_loaded,
        "model_mode": predictor.metadata.get("model_mode", "DEMO"),
        "model_1": pipeline["model_1"],
        "model_2": pipeline["model_2"],
        "drift_model": {
            "id": predictor.metadata.get("model_name", "AgriDrift-RF-DualRegressor"),
            "loaded": predictor.model_loaded,
            "mode": predictor.metadata.get("model_mode", "DEMO"),
        },
        "disclaimer": "Simulation and hackathon prototype — NOT a certified pesticide controller.",
    }


@router.get("/model/info")
def get_model_info():
    return predictor.get_info()


@router.get("/nozzles")
def list_nozzles():
    return {
        "nozzles": [spec.to_dict() for spec in NOZZLE_CATALOG.values()],
        "crops": CROP_CATALOG,
        "growth_stages": list(GROWTH_STAGES),
        "note": "Nozzle specifications are illustrative calibration parameters for simulation only.",
    }


@router.post("/predict")
def predict_spray_settings(req: PredictionRequest):
    try:
        pred = predictor.predict(
            wind_speed_ms=req.wind_speed,
            wind_direction_deg=req.wind_direction,
            drone_height_m=req.drone_height,
            drone_speed_ms=req.drone_speed,
            humidity_pct=req.humidity,
            nozzle_type=req.nozzle_type,
            crop_type=req.crop_type,
            growth_stage=req.growth_stage,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    safety = validate_spray_command(
        wind_speed_ms=req.wind_speed,
        wind_direction_deg=req.wind_direction,
        drone_height_m=req.drone_height,
        drone_speed_ms=req.drone_speed,
        humidity_pct=req.humidity,
        spray_angle_deg=pred["spray_angle"],
        spray_pressure_bar=pred["spray_pressure"],
        nozzle_type=req.nozzle_type,
        angle_std_deg=pred["uncertainty"]["angle_std_deg"],
        pressure_std_bar=pred["uncertainty"]["pressure_std_bar"],
        ood_flags=pred["ood_flags"],
        config=state_store.safety_config,
    )

    return {
        "spray_angle": pred["spray_angle"],
        "spray_yaw": pred["spray_yaw"],
        "spray_pressure": pred["spray_pressure"],
        "status": safety["status"],
        "model_mode": pred["model_mode"],
        "warnings": safety["warnings"],
        "units": {
            "angle": "degrees",
            "yaw": "degrees",
            "pressure": "bar",
            "flow_rate": "L/min",
            "vmd": "microns",
        },
        "flow_rate_lpm": pred["flow_rate_lpm"],
        "vmd_microns": pred["vmd_microns"],
        "cone_angle_deg": pred["cone_angle_deg"],
        "model_version": pred["model_version"],
        "prediction_engine": pred["prediction_engine"],
        "data_source": pred["data_source"],
        "uncertainty": pred["uncertainty"],
        "ood_flags": pred["ood_flags"],
        "safety": safety,
    }


@router.post("/safety-check")
def run_safety_check(req: SafetyCheckRequest):
    cfg = SafetyConfig(**req.safety_config.model_dump()) if req.safety_config else state_store.safety_config
    return validate_spray_command(
        wind_speed_ms=req.wind_speed,
        wind_direction_deg=req.wind_direction,
        drone_height_m=req.drone_height,
        drone_speed_ms=req.drone_speed,
        humidity_pct=req.humidity,
        spray_angle_deg=req.spray_angle,
        spray_pressure_bar=req.spray_pressure,
        nozzle_type=req.nozzle_type,
        config=cfg,
    )


@router.get("/simulation/config")
def get_simulation_config():
    return state_store.snapshot()


@router.post("/simulation/config")
def update_simulation_config(req: SimulationConfigRequest):
    if req.nozzle_type not in NOZZLE_CATALOG:
        raise HTTPException(status_code=400, detail=f"Unknown nozzle_type '{req.nozzle_type}'.")
    if req.crop_type not in CROP_CATALOG:
        raise HTTPException(status_code=400, detail=f"Unknown crop_type '{req.crop_type}'.")
    cfg_dict = req.model_dump(exclude={"safety_config"})
    scfg = SafetyConfig(**req.safety_config.model_dump()) if req.safety_config else None
    return state_store.update(cfg_dict, scfg)


@router.post("/simulation/reset")
def reset_simulation():
    return {
        "message": "Simulation configuration reset to default baseline.",
        "state": state_store.reset(),
    }


@router.post("/simulation/compare")
def compare_modes(req: CompareRequest):
    try:
        if req.manual_angle_deg is not None and req.manual_pressure_bar is not None:
            ai_angle = req.manual_angle_deg
            ai_yaw = req.wind_direction % 360.0
            ai_pressure = req.manual_pressure_bar
            prediction_source = "MANUAL_OVERRIDE"
        else:
            pred = predictor.predict(
                wind_speed_ms=req.wind_speed,
                wind_direction_deg=req.wind_direction,
                drone_height_m=req.drone_height,
                drone_speed_ms=req.drone_speed,
                humidity_pct=req.humidity,
                nozzle_type=req.nozzle_type,
                crop_type=req.crop_type,
                growth_stage=req.growth_stage,
            )
            ai_angle = pred["spray_angle"]
            ai_yaw = pred["spray_yaw"]
            ai_pressure = pred["spray_pressure"]
            prediction_source = pred["prediction_engine"]

        result = compare_conventional_vs_agridrift(
            wind_speed_ms=req.wind_speed,
            wind_direction_deg=req.wind_direction,
            drone_height_m=req.drone_height,
            drone_speed_ms=req.drone_speed,
            humidity_pct=req.humidity,
            nozzle_type=req.nozzle_type,
            ai_spray_angle_deg=ai_angle,
            ai_spray_yaw_deg=ai_yaw,
            ai_spray_pressure_bar=ai_pressure,
            n_particles=req.n_particles,
            seed=req.seed,
        )
        result["prediction_source"] = prediction_source
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
