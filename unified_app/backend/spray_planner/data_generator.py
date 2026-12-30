import json
from pathlib import Path
import numpy as np
from PIL import Image

from .config import DEFAULT_GRID_ROWS, DEFAULT_GRID_COLS


def _make_weed_field(rng: np.random.Generator, height: int = 200, width: int = 200, scenario: str = "mixed") -> np.ndarray:
    '''Generate a binary uint8 mask (255 = weedy rice, 0 = healthy crop).'''
    mask = np.zeros((height, width), dtype=np.uint8)
    if scenario == "clean":
        return mask

    n_patches = {
        "light": rng.integers(2, 5),
        "mixed": rng.integers(4, 9),
        "heavy": rng.integers(8, 15),
    }.get(scenario, rng.integers(3, 8))

    yy, xx = np.mgrid[0:height, 0:width]
    for _ in range(int(n_patches)):
        cy = rng.integers(0, height)
        cx = rng.integers(0, width)
        ry = rng.integers(12, 42 if scenario != "heavy" else 55)
        rx = rng.integers(12, 42 if scenario != "heavy" else 55)
        ellipse = ((yy - cy) / ry) ** 2 + ((xx - cx) / rx) ** 2 <= 1.0
        mask[ellipse] = 255

    # Small random weed specks
    speck_prob = {"light": 0.004, "mixed": 0.012, "heavy": 0.03}.get(scenario, 0.01)
    specks = rng.random((height, width)) < speck_prob
    mask[specks] = 255
    return mask


def _make_density_grid_rgb(mask: np.ndarray, grid_rows: int = DEFAULT_GRID_ROWS, grid_cols: int = DEFAULT_GRID_COLS) -> np.ndarray:
    '''Create a visual density-grid RGB image analogous to weedy_rice_density_grid.png.'''
    h, w = mask.shape
    cell_h = h // grid_rows
    cell_w = w // grid_cols
    rgb = np.zeros((h, w, 3), dtype=np.uint8)

    for r in range(grid_rows):
        for c in range(grid_cols):
            y0, y1 = r * cell_h, (r + 1) * cell_h if r < grid_rows - 1 else h
            x0, x1 = c * cell_w, (c + 1) * cell_w if c < grid_cols - 1 else w
            patch = mask[y0:y1, x0:x1]
            frac = float((patch > 127).mean())
            # Green (crop) -> Yellow (mixed) -> Red (heavy weed)
            red = int(np.clip(frac * 2 * 255, 0, 255))
            green = int(np.clip((1.0 - max(0.0, frac - 0.5) * 2) * 200, 40, 200))
            blue = int(np.clip((1.0 - frac) * 40, 0, 40))
            rgb[y0:y1, x0:x1, 0] = red
            rgb[y0:y1, x0:x1, 1] = green
            rgb[y0:y1, x0:x1, 2] = blue
    return rgb


def generate_run_folder(
    output_dir: Path,
    run_id: str,
    scenario: str = "mixed",
    seed: int = 42,
    grid_rows: int = DEFAULT_GRID_ROWS,
    grid_cols: int = DEFAULT_GRID_COLS,
) -> Path:
    rng = np.random.default_rng(seed)
    run_dir = Path(output_dir) / run_id
    run_dir.mkdir(parents=True, exist_ok=True)

    mask = _make_weed_field(rng, height=200, width=200, scenario=scenario)
    density_rgb = _make_density_grid_rgb(mask, grid_rows, grid_cols)

    Image.fromarray(mask, mode="L").save(run_dir / "weedy_rice_mask.png")
    Image.fromarray(density_rgb, mode="RGB").save(run_dir / "weedy_rice_density_grid.png")

    weed_pct = round(float((mask > 127).mean()) * 100.0, 2)
    results = {
        "run_id": run_id,
        "scenario": scenario,
        "image_width": int(mask.shape[1]),
        "image_height": int(mask.shape[0]),
        "grid_rows": grid_rows,
        "grid_cols": grid_cols,
        "weedy_rice_percentage": weed_pct,
        "crop_percentage": round(100.0 - weed_pct, 2),
        "total_pixels": int(mask.size),
        "weedy_rice_pixels": int((mask > 127).sum()),
        "status": "ok",
    }
    (run_dir / "results.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    return run_dir


if __name__ == "__main__":
    out = Path(__file__).resolve().parent.parent / "sample_runs"
    for idx, (rid, scen) in enumerate([
        ("sample_clean_field", "clean"),
        ("sample_mixed_infestation", "mixed"),
        ("sample_heavy_weed_field", "heavy"),
    ]):
        generate_run_folder(out, rid, scenario=scen, seed=100 + idx)
    print(f"Generated sample runs in {out}")
