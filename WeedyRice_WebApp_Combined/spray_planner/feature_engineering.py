import json
from pathlib import Path
from typing import Tuple, Dict, Any

import numpy as np
import pandas as pd
from PIL import Image

from .config import DEFAULT_GRID_ROWS, DEFAULT_GRID_COLS, FEATURE_COLUMNS


def load_run_artifacts(run_dir: Path) -> Tuple[Dict[str, Any], np.ndarray, np.ndarray]:
    '''Load results.json, weedy_rice_mask.png, and weedy_rice_density_grid.png from a run folder.'''
    run_dir = Path(run_dir)
    results_path = run_dir / "results.json"
    mask_path = run_dir / "weedy_rice_mask.png"
    density_path = run_dir / "weedy_rice_density_grid.png"

    if not mask_path.exists():
        raise FileNotFoundError(f"Missing required mask file: {mask_path}")

    results = {}
    if results_path.exists():
        results = json.loads(results_path.read_text(encoding="utf-8"))

    mask_img = Image.open(mask_path).convert("L")
    mask_arr = (np.asarray(mask_img, dtype=np.float32) > 127.0).astype(np.float32)

    if density_path.exists():
        density_img = Image.open(density_path).convert("RGB").resize(mask_img.size)
        density_arr = np.asarray(density_img, dtype=np.float32) / 255.0
    else:
        # Fallback if density grid is absent: synthesize from binary mask
        density_arr = np.stack([mask_arr, 1.0 - mask_arr, np.zeros_like(mask_arr)], axis=-1)

    return results, mask_arr, density_arr


def extract_grid_features(
    run_dir: Path,
    tank_capacity_l: float,
    available_pesticide_l: float,
    grid_rows: int = DEFAULT_GRID_ROWS,
    grid_cols: int = DEFAULT_GRID_COLS,
) -> pd.DataFrame:
    '''Convert a WeedyRice_WebApp run folder + drone tank inputs into cell-level ML features.'''
    if tank_capacity_l <= 0:
        raise ValueError("tank_capacity_l must be > 0")
    available_pesticide_l = float(np.clip(available_pesticide_l, 0.0, tank_capacity_l))

    results, mask_arr, density_arr = load_run_artifacts(run_dir)
    h, w = mask_arr.shape

    cell_h = max(1, h // grid_rows)
    cell_w = max(1, w // grid_cols)

    weed_grid = np.zeros((grid_rows, grid_cols), dtype=np.float32)
    density_grid = np.zeros((grid_rows, grid_cols), dtype=np.float32)

    for r in range(grid_rows):
        for c in range(grid_cols):
            y0, y1 = r * cell_h, (r + 1) * cell_h if r < grid_rows - 1 else h
            x0, x1 = c * cell_w, (c + 1) * cell_w if c < grid_cols - 1 else w
            weed_grid[r, c] = float(mask_arr[y0:y1, x0:x1].mean())
            # Red minus green dominance from density grid image normalized to [0, 1]
            cell_rgb = density_arr[y0:y1, x0:x1]
            red_dom = np.clip((cell_rgb[..., 0] - cell_rgb[..., 1] + 1.0) / 2.0, 0.0, 1.0)
            density_grid[r, c] = float(red_dom.mean())

    field_mean_weed = float(weed_grid.mean())
    n_cells = grid_rows * grid_cols
    tank_fill_ratio = available_pesticide_l / tank_capacity_l
    pesticide_per_cell_l = available_pesticide_l / n_cells

    rows = []
    for r in range(grid_rows):
        for c in range(grid_cols):
            wf = float(weed_grid[r, c])
            cf = 1.0 - wf
            di = float(density_grid[r, c])

            # 3x3 neighborhood mean weed fraction
            r0, r1 = max(0, r - 1), min(grid_rows, r + 2)
            c0, c1 = max(0, c - 1), min(grid_cols, c + 2)
            nb = weed_grid[r0:r1, c0:c1]
            neighbor_mean = float(nb.mean())
            edge_grad = float(np.abs(wf - neighbor_mean))

            rows.append({
                "row": r,
                "col": c,
                "weed_fraction": wf,
                "crop_fraction": cf,
                "density_intensity": di,
                "neighbor_weed_mean": neighbor_mean,
                "edge_gradient": edge_grad,
                "field_mean_weed": field_mean_weed,
                "tank_capacity_l": float(tank_capacity_l),
                "available_pesticide_l": float(available_pesticide_l),
                "tank_fill_ratio": float(tank_fill_ratio),
                "pesticide_per_cell_l": float(pesticide_per_cell_l),
            })

    df = pd.DataFrame(rows)
    df.attrs["run_metadata"] = results
    df.attrs["grid_rows"] = grid_rows
    df.attrs["grid_cols"] = grid_cols
    return df


def get_feature_matrix(df: pd.DataFrame) -> pd.DataFrame:
    return df[FEATURE_COLUMNS].copy()
