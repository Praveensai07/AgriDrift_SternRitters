"""
AgriDrift AI - Model Training & Evaluation Script.

Usage:
    # Train on synthetic DEMO dataset (clearly marked DEMO mode):
    python -m ml.train

    # Train on validated real-world CSV data later (zero frontend changes needed):
    python -m ml.train --csv path/to/field_trials.csv --mode TRAINED_CSV
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict

import joblib
import numpy as np
import sklearn
from sklearn.metrics import mean_absolute_error, mean_squared_error
from sklearn.model_selection import train_test_split

from ml.dataset import (
    FEATURE_NUMERIC,
    FEATURE_CATEGORICAL,
    TARGETS,
    generate_synthetic_demo_dataset,
    load_and_clean_csv,
)
from ml.model import build_rf_pipelines, build_xgb_pipelines

BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DATA_PATH = BASE_DIR / "data" / "demo_synthetic_training_data.csv"
SAVED_MODELS_DIR = BASE_DIR / "saved_models"
MODEL_ARTIFACT_PATH = SAVED_MODELS_DIR / "agridrift_rf_v1.joblib"
METADATA_PATH = SAVED_MODELS_DIR / "model_metadata.json"


def _eval_regression(y_true: np.ndarray, y_pred: np.ndarray) -> Dict[str, float]:
    mae = float(mean_absolute_error(y_true, y_pred))
    rmse = float(np.sqrt(mean_squared_error(y_true, y_pred)))
    return {"mae": round(mae, 4), "rmse": round(rmse, 4)}


def train_and_save(
    csv_path: Path | None = None,
    model_mode: str = "DEMO",
    n_demo_samples: int = 1800,
    test_size: float = 0.2,
    random_state: int = 42,
) -> Dict:
    SAVED_MODELS_DIR.mkdir(parents=True, exist_ok=True)

    if csv_path is None:
        df_raw = generate_synthetic_demo_dataset(
            n_samples=n_demo_samples,
            seed=random_state,
            save_path=DEFAULT_DATA_PATH,
        )
        data_file = DEFAULT_DATA_PATH
        model_mode = "DEMO"
    else:
        data_file = Path(csv_path)

    df, clean_stats = load_and_clean_csv(data_file)
    feature_cols = FEATURE_NUMERIC + FEATURE_CATEGORICAL
    X = df[feature_cols]
    y_angle = df["spray_angle_deg"].to_numpy(dtype=np.float64)
    y_pressure = df["spray_pressure_bar"].to_numpy(dtype=np.float64)

    # Strict held-out split before fitting any scaler/encoder/regressor (zero leakage)
    X_train, X_test, ya_train, ya_test, yp_train, yp_test = train_test_split(
        X, y_angle, y_pressure, test_size=test_size, random_state=random_state
    )

    # 1. Primary model: Random Forest Regressors
    rf_angle, rf_pressure = build_rf_pipelines(random_state=random_state)
    rf_angle.fit(X_train, ya_train)
    rf_pressure.fit(X_train, yp_train)

    rf_metrics = {
        "spray_angle_deg": _eval_regression(ya_test, rf_angle.predict(X_test)),
        "spray_pressure_bar": _eval_regression(yp_test, rf_pressure.predict(X_test)),
    }

    # 2. Optional comparison model: XGBoost
    xgb_metrics = None
    xgb_pipes = build_xgb_pipelines(random_state=random_state)
    if xgb_pipes is not None:
        xgb_angle, xgb_pressure = xgb_pipes
        xgb_angle.fit(X_train, ya_train)
        xgb_pressure.fit(X_train, yp_train)
        xgb_metrics = {
            "spray_angle_deg": _eval_regression(ya_test, xgb_angle.predict(X_test)),
            "spray_pressure_bar": _eval_regression(yp_test, xgb_pressure.predict(X_test)),
        }

    # Training feature bounds strictly from X_train for out-of-distribution (OOD) detection
    feature_bounds = {}
    for col in ["wind_speed_ms", "drone_height_m", "drone_speed_ms", "humidity_pct"]:
        feature_bounds[col] = {
            "min": round(float(X_train[col].min()), 3),
            "max": round(float(X_train[col].max()), 3),
            "mean": round(float(X_train[col].mean()), 3),
            "std": round(float(X_train[col].std()), 3),
        }

    metadata = {
        "model_name": "AgriDrift-RF-DualRegressor",
        "model_version": "1.0.0",
        "model_mode": model_mode,
        "data_source": clean_stats["data_source"],
        "is_synthetic_demo": model_mode == "DEMO" or "SYNTHETIC" in clean_stats["data_source"],
        "disclaimer": (
            "DEMO model trained on synthetic physics-heuristic samples to validate the ML pipeline. "
            "MAE/RMSE measure fit to synthetic data, NOT real-world field accuracy."
            if model_mode == "DEMO"
            else "Trained on user-supplied CSV dataset; verify generalization on unseen field/flight trials."
        ),
        "trained_at_utc": datetime.now(timezone.utc).isoformat(),
        "sklearn_version": sklearn.__version__,
        "dataset_stats": {
            **clean_stats,
            "train_rows": int(len(X_train)),
            "test_rows": int(len(X_test)),
            "split_strategy": f"random_holdout_{int((1-test_size)*100)}_{int(test_size*100)}_no_leakage",
            "dataset_file": data_file.name,
        },
        "features": {
            "numeric": FEATURE_NUMERIC,
            "categorical": FEATURE_CATEGORICAL,
            "targets": TARGETS,
        },
        "training_bounds": feature_bounds,
        "metrics": {
            "random_forest": rf_metrics,
            "xgboost_comparison": xgb_metrics,
            "xgboost_available": xgb_metrics is not None,
        },
        "notes": {
            "humidity_policy": (
                "Humidity is included as a logged feature but does NOT directly alter predicted "
                "pressure in DEMO mode; it acts in the D^2-law evaporation simulation."
            ),
            "paddy_unet_integration": (
                "Pre-flight 4-class paddy U-Net (paddy_segmentation_model1) is currently training-pending "
                "and decoupled from this spray-controller regressor."
            ),
        },
    }

    artifact = {
        "angle_pipeline": rf_angle,
        "pressure_pipeline": rf_pressure,
        "metadata": metadata,
    }
    joblib.dump(artifact, MODEL_ARTIFACT_PATH)
    with open(METADATA_PATH, "w", encoding="utf-8") as fh:
        json.dump(metadata, fh, indent=2)

    return metadata


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Train AgriDrift AI spray controller ML models.")
    parser.add_argument("--csv", type=str, default=None, help="Optional CSV path with real experimental data.")
    parser.add_argument("--mode", type=str, default="TRAINED_CSV", help="Mode tag when --csv is supplied.")
    parser.add_argument("--samples", type=int, default=1800, help="Synthetic sample count in DEMO mode.")
    args = parser.parse_args()

    csv_p = Path(args.csv) if args.csv else None
    meta = train_and_save(csv_path=csv_p, model_mode=args.mode if csv_p else "DEMO", n_demo_samples=args.samples)
    print(json.dumps(meta, indent=2))
