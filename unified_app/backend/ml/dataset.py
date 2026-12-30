"""
AgriDrift AI - Dataset Loading, Cleaning, Feature Engineering & Synthetic DEMO Generator.

Supports:
  1. Loading real experimental CSV datasets (`load_and_clean_csv`) with strict validation.
  2. Generating a clearly labeled SYNTHETIC DEMO dataset (`generate_synthetic_demo_dataset`)
     using the transparent simplified physics heuristic in `simulation/spray_physics.py`.
"""

from __future__ import annotations

import math
from pathlib import Path
from typing import Dict, List, Tuple
import numpy as np
import pandas as pd

from simulation.spray_physics import (
    NOZZLE_CATALOG,
    CROP_CATALOG,
    GROWTH_STAGES,
    compute_physics_demo_targets,
)

REQUIRED_COLUMNS = [
    "wind_speed_ms",
    "wind_direction_deg",
    "drone_height_m",
    "drone_speed_ms",
    "humidity_pct",
    "nozzle_type",
    "crop_type",
    "growth_stage",
    "spray_angle_deg",
    "spray_pressure_bar",
]

FEATURE_NUMERIC = [
    "wind_speed_ms",
    "wind_dir_sin",
    "wind_dir_cos",
    "drone_height_m",
    "drone_speed_ms",
    "humidity_pct",
]

FEATURE_CATEGORICAL = ["nozzle_type", "crop_type", "growth_stage"]

TARGETS = ["spray_angle_deg", "spray_pressure_bar"]


def add_circular_wind_features(df: pd.DataFrame) -> pd.DataFrame:
    """Encode wind_direction_deg cyclically so 359 deg and 1 deg are adjacent."""
    out = df.copy()
    rad = np.radians(out["wind_direction_deg"].astype(float) % 360.0)
    out["wind_dir_sin"] = np.sin(rad)
    out["wind_dir_cos"] = np.cos(rad)
    return out


def generate_synthetic_demo_dataset(
    n_samples: int = 1800,
    seed: int = 42,
    save_path: Path | None = None,
) -> pd.DataFrame:
    """
    Create a clearly labeled SYNTHETIC DEMONSTRATION CSV dataset.

    NOTE: Targets are generated deterministically from the transparent simplified physics
    heuristic plus tiny measurement-like jitter (sigma_angle=0.35 deg, sigma_p=0.04 bar)
    strictly to exercise the ML training pipeline. NEVER claim this proves real-world accuracy.
    """
    rng = np.random.default_rng(seed)
    nozzle_ids = list(NOZZLE_CATALOG.keys())
    crop_ids = list(CROP_CATALOG.keys())

    rows: List[Dict] = []
    for i in range(n_samples):
        wind_speed = float(np.round(rng.uniform(0.0, 12.0), 3))
        wind_dir = float(np.round(rng.uniform(0.0, 360.0), 2))
        height = float(np.round(rng.uniform(1.0, 10.0), 2))
        drone_speed = float(np.round(rng.uniform(0.5, 8.0), 2))
        humidity = float(np.round(rng.uniform(20.0, 95.0), 1))
        nozzle_type = str(rng.choice(nozzle_ids))
        crop_type = str(rng.choice(crop_ids))
        growth_stage = str(rng.choice(GROWTH_STAGES))

        base_angle, base_pressure = compute_physics_demo_targets(
            wind_speed_ms=wind_speed,
            wind_direction_deg=wind_dir,
            drone_height_m=height,
            drone_speed_ms=drone_speed,
            humidity_pct=humidity,
            nozzle_type=nozzle_type,
            crop_type=crop_type,
            growth_stage=growth_stage,
        )

        # Tiny synthetic noise representing sensor/actuator tolerance in demo mode
        nozzle = NOZZLE_CATALOG[nozzle_type]
        noisy_angle = float(np.clip(base_angle + rng.normal(0.0, 0.35), 0.0, nozzle.max_gimbal_angle_deg))
        noisy_pressure = float(
            np.clip(base_pressure + rng.normal(0.0, 0.04), nozzle.pressure_min_bar, nozzle.pressure_max_bar)
        )

        rows.append(
            {
                "sample_id": f"DEMO_{i:05d}",
                "wind_speed_ms": wind_speed,
                "wind_direction_deg": wind_dir,
                "drone_height_m": height,
                "drone_speed_ms": drone_speed,
                "humidity_pct": humidity,
                "nozzle_type": nozzle_type,
                "crop_type": crop_type,
                "growth_stage": growth_stage,
                "spray_angle_deg": round(noisy_angle, 3),
                "spray_pressure_bar": round(noisy_pressure, 3),
                "data_source": "SYNTHETIC_DEMO_PHYSICS_V1",
            }
        )

    df = pd.DataFrame(rows)
    if save_path is not None:
        save_path.parent.mkdir(parents=True, exist_ok=True)
        df.to_csv(save_path, index=False)
    return df


def load_and_clean_csv(csv_path: Path) -> Tuple[pd.DataFrame, Dict]:
    """Load, validate, and clean training CSV without imputing bogus target values."""
    df = pd.read_csv(csv_path)
    missing = [col for col in REQUIRED_COLUMNS if col not in df.columns]
    if missing:
        raise ValueError(f"Training CSV is missing required columns: {missing}")

    raw_rows = len(df)
    # Coerce numeric columns cleanly and drop malformed/NaN rows
    numeric_cols = [
        "wind_speed_ms",
        "wind_direction_deg",
        "drone_height_m",
        "drone_speed_ms",
        "humidity_pct",
        "spray_angle_deg",
        "spray_pressure_bar",
    ]
    for c in numeric_cols:
        df[c] = pd.to_numeric(df[c], errors="coerce")

    df = df.dropna(subset=REQUIRED_COLUMNS).copy()
    # Physical sanity filter
    df = df[
        (df["wind_speed_ms"] >= 0.0)
        & (df["drone_height_m"] > 0.0)
        & (df["drone_speed_ms"] >= 0.0)
        & (df["humidity_pct"].between(0.0, 100.0))
        & (df["spray_angle_deg"] >= 0.0)
        & (df["spray_pressure_bar"] > 0.0)
    ].copy()

    df["nozzle_type"] = df["nozzle_type"].astype(str).str.strip()
    df["crop_type"] = df["crop_type"].astype(str).str.strip()
    df["growth_stage"] = df["growth_stage"].astype(str).str.strip()

    # Keep known categories or pass through safely (OneHotEncoder uses handle_unknown='ignore')
    df = add_circular_wind_features(df)

    stats = {
        "raw_rows": raw_rows,
        "clean_rows": len(df),
        "dropped_rows": raw_rows - len(df),
        "data_source": (
            str(df["data_source"].iloc[0])
            if "data_source" in df.columns and len(df) > 0
            else "EXTERNAL_CSV"
        ),
    }
    return df, stats
