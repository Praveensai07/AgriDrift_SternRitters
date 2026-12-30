import argparse
import json
from pathlib import Path
from typing import Dict, Any

import joblib
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.colors import ListedColormap
from matplotlib.patches import Patch
import numpy as np
import pandas as pd

from .config import (
    CLASSIFIER_PATH,
    REGRESSOR_PATH,
    CLASS_LABELS,
    DEFAULT_GRID_ROWS,
    DEFAULT_GRID_COLS,
)
from .feature_engineering import extract_grid_features, get_feature_matrix
from .optimizer import apply_tank_constraint


def load_models():
    if not CLASSIFIER_PATH.exists() or not REGRESSOR_PATH.exists():
        raise FileNotFoundError(
            "Trained models not found. Run `python -m src.train_model` first."
        )
    return joblib.load(CLASSIFIER_PATH), joblib.load(REGRESSOR_PATH)


def save_spray_map(df: pd.DataFrame, output_path: Path, grid_rows: int, grid_cols: int, title: str):
    grid = np.zeros((grid_rows, grid_cols), dtype=int)
    for _, row in df.iterrows():
        grid[int(row["row"]), int(row["col"])] = int(row["final_class"])

    # 0=NO_SPRAY (grey), 1=LOW_SPRAY (yellow), 2=MEDIUM_SPRAY (light green), 3=HIGH_SPRAY (dark green)
    cmap = ListedColormap(["#9e9e9e", "#f9c74f", "#90be6d", "#2d6a4f"])
    fig, ax = plt.subplots(figsize=(6.5, 5.5), dpi=140)
    ax.imshow(grid, cmap=cmap, vmin=0, vmax=3, origin="upper")

    ax.set_xticks(np.arange(-0.5, grid_cols, 1), minor=True)
    ax.set_yticks(np.arange(-0.5, grid_rows, 1), minor=True)
    ax.grid(which="minor", color="white", linestyle="-", linewidth=1.0)
    ax.tick_params(which="minor", bottom=False, left=False)
    ax.set_xlabel("Grid Column")
    ax.set_ylabel("Grid Row")
    ax.set_title(title)

    legend_handles = [
        Patch(facecolor="#2d6a4f", label="HIGH_SPRAY (Full Crop)"),
        Patch(facecolor="#90be6d", label="MEDIUM_SPRAY (Mixed)"),
        Patch(facecolor="#f9c74f", label="LOW_SPRAY (Weedy)"),
        Patch(facecolor="#9e9e9e", label="NO_SPRAY (Heavy Weed / Saved)"),
    ]
    ax.legend(handles=legend_handles, loc="upper center", bbox_to_anchor=(0.5, -0.14), ncol=2, frameon=False)
    plt.tight_layout()
    fig.savefig(output_path, bbox_inches="tight")
    plt.close(fig)


def predict_spray_plan(
    run_dir: Path,
    tank_capacity_l: float,
    available_pesticide_l: float,
    output_dir: Path,
    grid_rows: int = DEFAULT_GRID_ROWS,
    grid_cols: int = DEFAULT_GRID_COLS,
) -> Dict[str, Any]:
    run_dir = Path(run_dir)
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    clf, reg = load_models()
    features_df = extract_grid_features(
        run_dir,
        tank_capacity_l=tank_capacity_l,
        available_pesticide_l=available_pesticide_l,
        grid_rows=grid_rows,
        grid_cols=grid_cols,
    )
    X = get_feature_matrix(features_df)

    features_df["pred_class"] = clf.predict(X)
    features_df["pred_label"] = [CLASS_LABELS[int(c)] for c in features_df["pred_class"]]
    features_df["pred_dose_l"] = np.clip(reg.predict(X), 0.0, None)

    planned_df = apply_tank_constraint(features_df, available_pesticide_l)

    csv_path = output_dir / "spray_grid.csv"
    map_path = output_dir / "spray_map.png"
    json_path = output_dir / "spray_plan.json"

    planned_df.to_csv(csv_path, index=False)
    title = (
        f"AgriDrift Spray Plan | Tank: {available_pesticide_l:.1f}/{tank_capacity_l:.1f} L"
    )
    save_spray_map(planned_df, map_path, grid_rows, grid_cols, title)

    class_counts = {
        label: int((planned_df["final_label"] == label).sum())
        for label in CLASS_LABELS.values()
    }
    total_raw_l = float(planned_df["pred_dose_l"].sum())
    total_alloc_l = float(planned_df["allocated_dose_l"].sum())

    summary = {
        "run_dir": str(run_dir),
        "tank_capacity_l": float(tank_capacity_l),
        "available_pesticide_l": float(available_pesticide_l),
        "grid_rows": grid_rows,
        "grid_cols": grid_cols,
        "total_cells": int(len(planned_df)),
        "mean_weed_fraction": round(float(planned_df["weed_fraction"].mean()), 4),
        "mean_crop_fraction": round(float(planned_df["crop_fraction"].mean()), 4),
        "total_requested_pesticide_l": round(total_raw_l, 4),
        "total_allocated_pesticide_l": round(total_alloc_l, 4),
        "remaining_pesticide_l": round(max(0.0, available_pesticide_l - total_alloc_l), 4),
        "budget_constrained": bool(planned_df["budget_limited"].any()),
        "zone_counts": class_counts,
        "artifacts": {
            "spray_grid_csv": str(csv_path.name),
            "spray_map_png": str(map_path.name),
            "spray_plan_json": str(json_path.name),
        },
        "cells": planned_df[
            ["row", "col", "weed_fraction", "crop_fraction", "final_class", "final_label", "allocated_dose_l", "budget_limited"]
        ].to_dict(orient="records"),
    }
    json_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    return summary


def main():
    parser = argparse.ArgumentParser(description="AgriDrift Spray Priority Predictor")
    parser.add_argument("--run_dir", required=True, help="Path to WeedyRice_WebApp run folder")
    parser.add_argument("--tank_capacity", type=float, required=True, help="Drone tank capacity in liters")
    parser.add_argument("--available_pesticide", type=float, required=True, help="Available pesticide in liters")
    parser.add_argument("--output_dir", default="outputs/latest", help="Directory for spray plan outputs")
    args = parser.parse_args()

    result = predict_spray_plan(
        run_dir=Path(args.run_dir),
        tank_capacity_l=args.tank_capacity,
        available_pesticide_l=args.available_pesticide,
        output_dir=Path(args.output_dir),
    )
    print(json.dumps({k: v for k, v in result.items() if k != "cells"}, indent=2))


if __name__ == "__main__":
    main()
