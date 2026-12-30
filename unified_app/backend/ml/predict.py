"""
AgriDrift AI - Model Loader, Inference Engine, Tree-Variance Uncertainty & OOD Checker.

Gracefully handles missing or version-mismatched Joblib artifacts by falling back to the
transparent physics-based DEMO heuristic without crashing the FastAPI server.
"""

from __future__ import annotations

import json
import math
import warnings
from pathlib import Path
from typing import Dict, List, Optional

import joblib
import numpy as np
import pandas as pd

from ml.dataset import FEATURE_NUMERIC, FEATURE_CATEGORICAL
from simulation.spray_physics import (
    get_nozzle,
    nozzle_flow_rate_lpm,
    estimate_vmd_um,
    effective_cone_angle_deg,
    compute_physics_demo_targets,
)

BASE_DIR = Path(__file__).resolve().parent.parent
MODEL_ARTIFACT_PATH = BASE_DIR / "saved_models" / "agridrift_rf_v1.joblib"
METADATA_PATH = BASE_DIR / "saved_models" / "model_metadata.json"


class SprayPredictor:
    """Thread-safe prediction wrapper with graceful missing-model DEMO fallback."""

    def __init__(self, artifact_path: Path = MODEL_ARTIFACT_PATH, metadata_path: Path = METADATA_PATH):
        self.artifact_path = Path(artifact_path)
        self.metadata_path = Path(metadata_path)
        self.angle_pipeline = None
        self.pressure_pipeline = None
        self.metadata: Dict = {}
        self.model_loaded = False
        self.load_error: Optional[str] = None
        self.load()

    def load(self) -> None:
        if not self.artifact_path.exists():
            self.model_loaded = False
            self.load_error = f"Artifact not found at {self.artifact_path.name}; using physics DEMO fallback."
            self.metadata = self._fallback_metadata()
            return

        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                artifact = joblib.load(self.artifact_path)
            self.angle_pipeline = artifact["angle_pipeline"]
            self.pressure_pipeline = artifact["pressure_pipeline"]
            self.metadata = artifact.get("metadata", {})
            if not self.metadata and self.metadata_path.exists():
                self.metadata = json.loads(self.metadata_path.read_text(encoding="utf-8"))
            self.model_loaded = True
            self.load_error = None
        except Exception as exc:
            self.model_loaded = False
            self.angle_pipeline = None
            self.pressure_pipeline = None
            self.load_error = f"Could not load joblib artifact ({type(exc).__name__}: {exc}); using physics DEMO fallback."
            self.metadata = self._fallback_metadata()

    def _fallback_metadata(self) -> Dict:
        return {
            "model_name": "Physics-Heuristic-Fallback",
            "model_version": "1.0.0-fallback",
            "model_mode": "DEMO",
            "data_source": "PHYSICS_HEURISTIC_NO_WEIGHTS",
            "is_synthetic_demo": True,
            "disclaimer": (
                "No compatible trained ML weights loaded. Serving transparent simplified physics "
                "DEMO predictions. Run `python -m ml.train` to generate/refresh Joblib weights."
            ),
            "training_bounds": {
                "wind_speed_ms": {"min": 0.0, "max": 12.0},
                "drone_height_m": {"min": 1.0, "max": 10.0},
                "drone_speed_ms": {"min": 0.5, "max": 8.0},
                "humidity_pct": {"min": 20.0, "max": 95.0},
            },
            "metrics": {"random_forest": None, "xgboost_comparison": None, "xgboost_available": False},
        }

    def get_info(self) -> Dict:
        return {
            "model_loaded": self.model_loaded,
            "load_note": self.load_error,
            "artifact_file": self.artifact_path.name,
            **self.metadata,
        }

    def _check_ood(
        self,
        wind_speed_ms: float,
        drone_height_m: float,
        drone_speed_ms: float,
        humidity_pct: float,
    ) -> List[str]:
        bounds = self.metadata.get("training_bounds", {})
        flags: List[str] = []
        values = {
            "wind_speed_ms": wind_speed_ms,
            "drone_height_m": drone_height_m,
            "drone_speed_ms": drone_speed_ms,
            "humidity_pct": humidity_pct,
        }
        for key, val in values.items():
            b = bounds.get(key)
            if not b:
                continue
            if val < b["min"] or val > b["max"]:
                flags.append(f"{key}={val} outside training range [{b['min']}, {b['max']}]")
        return flags

    def _tree_std(self, pipeline, X_df: pd.DataFrame) -> Optional[float]:
        """Compute prediction spread (std dev) across RandomForest estimators."""
        try:
            prep = pipeline.named_steps["prep"]
            rf = pipeline.named_steps["model"]
            X_t = prep.transform(X_df)
            preds = np.array([est.predict(X_t)[0] for est in rf.estimators_], dtype=np.float64)
            return float(np.std(preds))
        except Exception:
            return None

    def predict(
        self,
        *,
        wind_speed_ms: float,
        wind_direction_deg: float,
        drone_height_m: float,
        drone_speed_ms: float,
        humidity_pct: float,
        nozzle_type: str = "flat_fan_11002",
        crop_type: str = "paddy",
        growth_stage: str = "flowering",
    ) -> Dict:
        nozzle = get_nozzle(nozzle_type)
        ood_flags = self._check_ood(wind_speed_ms, drone_height_m, drone_speed_ms, humidity_pct)

        if self.model_loaded and self.angle_pipeline is not None and self.pressure_pipeline is not None:
            rad = math.radians(wind_direction_deg % 360.0)
            row = {
                "wind_speed_ms": float(wind_speed_ms),
                "wind_dir_sin": math.sin(rad),
                "wind_dir_cos": math.cos(rad),
                "drone_height_m": float(drone_height_m),
                "drone_speed_ms": float(drone_speed_ms),
                "humidity_pct": float(humidity_pct),
                "nozzle_type": str(nozzle_type),
                "crop_type": str(crop_type),
                "growth_stage": str(growth_stage),
            }
            X_df = pd.DataFrame([row], columns=FEATURE_NUMERIC + FEATURE_CATEGORICAL)
            raw_angle = float(self.angle_pipeline.predict(X_df)[0])
            raw_pressure = float(self.pressure_pipeline.predict(X_df)[0])
            angle_std = self._tree_std(self.angle_pipeline, X_df)
            pressure_std = self._tree_std(self.pressure_pipeline, X_df)
            source_engine = "RANDOM_FOREST_REGRESSOR"
        else:
            raw_angle, raw_pressure = compute_physics_demo_targets(
                wind_speed_ms=wind_speed_ms,
                wind_direction_deg=wind_direction_deg,
                drone_height_m=drone_height_m,
                drone_speed_ms=drone_speed_ms,
                humidity_pct=humidity_pct,
                nozzle_type=nozzle_type,
                crop_type=crop_type,
                growth_stage=growth_stage,
            )
            angle_std = None
            pressure_std = None
            source_engine = "PHYSICS_HEURISTIC_FALLBACK"

        # Note: Do NOT silently clamp before safety validation — let safety_check flag out-of-range predictions!
        spray_angle = round(max(0.0, raw_angle), 2)
        spray_pressure = round(raw_pressure, 2)
        spray_yaw = round(wind_direction_deg % 360.0, 1)

        # Derived illustrative nozzle metrics (from calibration catalog)
        clamped_p = float(np.clip(spray_pressure, nozzle.pressure_min_bar, nozzle.pressure_max_bar))
        flow_lpm = nozzle_flow_rate_lpm(nozzle, clamped_p)
        vmd_um = estimate_vmd_um(nozzle, clamped_p)
        cone_deg = effective_cone_angle_deg(nozzle, clamped_p)

        return {
            "spray_angle": spray_angle,
            "spray_yaw": spray_yaw,
            "spray_pressure": spray_pressure,
            "flow_rate_lpm": round(flow_lpm, 3),
            "vmd_microns": round(vmd_um, 1),
            "cone_angle_deg": round(cone_deg, 1),
            "model_mode": self.metadata.get("model_mode", "DEMO"),
            "model_version": self.metadata.get("model_version", "1.0.0"),
            "data_source": self.metadata.get("data_source", "SYNTHETIC_DEMO_PHYSICS_V1"),
            "prediction_engine": source_engine,
            "uncertainty": {
                "angle_std_deg": round(angle_std, 3) if angle_std is not None else None,
                "pressure_std_bar": round(pressure_std, 3) if pressure_std is not None else None,
            },
            "ood_flags": ood_flags,
        }
