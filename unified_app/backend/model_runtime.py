from __future__ import annotations

from pathlib import Path
import sys

import numpy as np
import torch
from PIL import Image, ImageDraw

_HERE = Path(__file__).resolve().parent
_CANDIDATES = [
    _HERE / "WeedyRice_Model_Release",
    _HERE.parent / "WeedyRice_Model_Release",
    _HERE.parent.parent / "WeedyRice_Model_Release",
]
MODEL_DIR = next((p for p in _CANDIDATES if (p / "model.py").is_file()), _CANDIDATES[0])
sys.path.insert(0, str(MODEL_DIR))
from model import UNet


def load_model(checkpoint_path: str | Path):
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    checkpoint = torch.load(checkpoint_path, map_location=device, weights_only=False)
    model = UNet(**checkpoint["model_config"]).to(device)
    model.load_state_dict(checkpoint["model_state_dict"])
    model.eval()
    config = {
        "model_id": "WeedyRice-UNet-v1",
        "image_size": int(checkpoint["image_size"]),
        "classes": checkpoint.get("classes", ["non_weedy_rice", "weedy_rice"]),
        "positive_class_id": int(checkpoint.get("positive_class_id", 1)),
        "checkpoint_epoch": int(checkpoint.get("epoch", 8)),
    }
    return model, device, config


def _vegetation_proxy(rgb: np.ndarray) -> np.ndarray:
    """Loose RGB vegetation cue for display only; not a trained crop classifier."""
    pixels = rgb.astype(np.int16)
    red, green, blue = pixels[..., 0], pixels[..., 1], pixels[..., 2]
    excess_green = 2 * green - red - blue
    return (excess_green > 8) & (green >= red * 0.85) & (green >= blue * 0.85)


def _density_grid(mask: np.ndarray, vegetation: np.ndarray, image: Image.Image,
                  rows: int = 5, columns: int = 5):
    height, width = mask.shape
    source = np.asarray(image.convert("RGB"), dtype=np.uint8)
    overlay = image.convert("RGBA")
    tint = Image.new("RGBA", overlay.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(tint)
    cells = []
    for row in range(rows):
        y1, y2 = round(row * height / rows), round((row + 1) * height / rows)
        for col in range(columns):
            x1, x2 = round(col * width / columns), round((col + 1) * width / columns)
            region = np.s_[y1:y2, x1:x2]
            weed_pct = 100.0 * float(mask[region].mean()) if mask[region].size else 0.0
            veg_pct = 100.0 * float(vegetation[region].mean()) if vegetation[region].size else 0.0
            cells.append({
                "cell_id": f"R{row + 1}C{col + 1}", "row": row, "column": col,
                "x1": x1, "y1": y1, "x2": x2, "y2": y2,
                "weedy_rice_pixel_percentage": round(weed_pct, 2),
                "rgb_vegetation_proxy_percentage": round(veg_pct, 2),
            })
            green_alpha = int(28 + 112 * veg_pct / 100.0)
            draw.rectangle((x1, y1, max(x1, x2 - 1), max(y1, y2 - 1)),
                           fill=(36, 180, 83, green_alpha), outline=(255, 255, 255, 235), width=2)
            draw.text((x1 + 7, y1 + 6), f"G {veg_pct:.0f}%", fill=(12, 24, 17, 255),
                      stroke_width=2, stroke_fill=(255, 255, 255, 240))
            draw.text((x1 + 7, y1 + 22), f"R {weed_pct:.0f}%", fill=(135, 20, 25, 255),
                      stroke_width=2, stroke_fill=(255, 255, 255, 240))

    arr = np.asarray(overlay, dtype=np.uint8).copy()
    cell_h, cell_w = height / rows, width / columns
    for row in range(rows):
        y1, y2 = round(row * cell_h), round((row + 1) * cell_h)
        for col in range(columns):
            x1, x2 = round(col * cell_w), round((col + 1) * cell_w)
            local_veg = float(vegetation[y1:y2, x1:x2].mean()) if y2 > y1 and x2 > x1 else 0
            alpha = 0.18 + 0.42 * local_veg
            patch = arr[y1:y2, x1:x2, :3].astype(np.float32)
            cue = vegetation[y1:y2, x1:x2] & ~mask[y1:y2, x1:x2]
            patch[cue] = patch[cue] * (1 - alpha) + np.array([35, 205, 92]) * alpha
            patch[mask[y1:y2, x1:x2]] = patch[mask[y1:y2, x1:x2]] * 0.30 + np.array([236, 45, 52]) * 0.70
            arr[y1:y2, x1:x2, :3] = np.clip(patch, 0, 255).astype(np.uint8)
    base = Image.fromarray(arr).convert("RGBA")
    return Image.alpha_composite(base, tint).convert("RGB"), cells


@torch.inference_mode()
def predict_outputs(model, original: Image.Image, config: dict, device: torch.device, output_dir: Path):
    original = original.convert("RGB")
    size = config["image_size"]
    resized = original.resize((size, size), Image.Resampling.BILINEAR)
    x = np.asarray(resized, dtype=np.float32) / 255.0
    tensor = torch.from_numpy(x.transpose(2, 0, 1).copy()).unsqueeze(0).to(device)
    logits = model(tensor)
    positive_id = config["positive_class_id"]
    small_mask = logits.argmax(1)[0].cpu().numpy().astype(np.uint8) == positive_id
    binary = Image.fromarray(small_mask.astype(np.uint8) * 255, mode="L")
    binary = binary.resize(original.size, Image.Resampling.NEAREST)
    mask = np.asarray(binary, dtype=np.uint8) > 0
    rgb = np.asarray(original, dtype=np.uint8)
    vegetation = _vegetation_proxy(rgb) & ~mask
    density_image, cells = _density_grid(mask, vegetation, original)
    output_dir.mkdir(parents=True, exist_ok=True)
    mask_path = output_dir / "weedy_rice_mask.png"
    density_path = output_dir / "weedy_rice_density_grid.png"
    binary.save(mask_path)
    density_image.save(density_path)

    return {
        "model_id": config["model_id"],
        "task": "weedy-rice pixel segmentation",
        "positive_class": "weedy_rice",
        "image_width": original.width,
        "image_height": original.height,
        "predicted_weedy_rice_pixel_percentage": round(100.0 * float(mask.mean()), 4),
        "density_definition": "Each image-space grid cell reports model-predicted weedy-rice pixel share and a simple RGB vegetation-proxy share. The green proxy is not a trained crop class, canopy measurement, or physical ground-area percentage.",
        "density_grid": {"rows": 5, "columns": 5, "cells": cells},
        "artifacts": {"mask": mask_path, "density_grid": density_path},
        "mask_legend": {"white": "predicted weedy rice", "black": "not predicted as weedy rice"},
        "density_legend": {"red": "predicted weedy rice", "green": "RGB vegetation proxy; stronger green means higher proxy share in that cell"},
        "description": "Output 1 is a black-and-white binary weedy-rice prediction mask. Output 2 overlays model-predicted weeds in red and an RGB vegetation proxy in green; green does not confirm ordinary crop plants.",
    }
