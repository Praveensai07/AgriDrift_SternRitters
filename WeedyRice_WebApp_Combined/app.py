from __future__ import annotations

import io
import json
import math
import uuid
from datetime import datetime, timezone
from pathlib import Path

from flask import Flask, jsonify, request, send_from_directory
from PIL import Image, UnidentifiedImageError

from model_runtime import load_model, predict_outputs
from spray_planner.predict import predict_spray_plan


ROOT = Path(__file__).resolve().parent
RUNS_DIR = ROOT / "runs"
STATIC_DIR = ROOT / "static"
MODEL_DIR = ROOT.parent / "WeedyRice_Model_Release"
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
}

Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
app = Flask(__name__, static_folder=str(STATIC_DIR), static_url_path="/static")
app.config["MAX_CONTENT_LENGTH"] = MAX_UPLOAD_BYTES
RUNS_DIR.mkdir(parents=True, exist_ok=True)

if not CHECKPOINT_PATH.is_file():
    raise FileNotFoundError(f"Model checkpoint is missing: {CHECKPOINT_PATH}")
MODEL, DEVICE, MODEL_CONFIG = load_model(CHECKPOINT_PATH)


def _is_valid_run_id(run_id: str) -> bool:
    return len(run_id) == 32 and all(ch in "0123456789abcdef" for ch in run_id)


@app.get("/")
def index():
    return send_from_directory(STATIC_DIR, "index.html")


@app.get("/health")
def health():
    return jsonify({
        "status": "ready",
        "model_1": "WeedyRice-UNet-v1",
        "model_2": "AgriDrift-SprayPlanner-RF-v1",
        "device": str(DEVICE),
    })


@app.post("/api/predict")
def predict():
    uploaded = request.files.get("image")
    if uploaded is None or not uploaded.filename:
        return jsonify({"error": "Choose an image to analyze."}), 400
    suffix = Path(uploaded.filename).suffix.lower()
    if suffix not in ALLOWED_EXTENSIONS:
        return jsonify({"error": "Upload a JPG, PNG, or TIFF image."}), 400

    payload = uploaded.read(MAX_UPLOAD_BYTES + 1)
    if len(payload) > MAX_UPLOAD_BYTES:
        return jsonify({"error": "Image is larger than the 25 MB upload limit."}), 413
    try:
        with Image.open(io.BytesIO(payload)) as check:
            check.verify()
        with Image.open(io.BytesIO(payload)) as source:
            original = source.convert("RGB")
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
        return jsonify({"error": "The uploaded file could not be read as a supported image."}), 400

    run_id = uuid.uuid4().hex
    out_dir = RUNS_DIR / run_id
    out_dir.mkdir(parents=True, exist_ok=False)
    result = predict_outputs(MODEL, original, MODEL_CONFIG, DEVICE, out_dir)
    result["run_id"] = run_id
    result["input_filename"] = Path(uploaded.filename).name
    result["created_at_utc"] = datetime.now(timezone.utc).isoformat()
    result["artifacts"] = {
        name: f"/runs/{run_id}/{path.name}" for name, path in result["artifacts"].items()
    }
    (out_dir / "results.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    return jsonify(result)


@app.post("/api/spray-plan")
def spray_plan():
    data = request.get_json(silent=True) or {}
    run_id = str(data.get("run_id", "")).strip()
    if not _is_valid_run_id(run_id):
        return jsonify({"error": "Invalid run_id. Run Model 1 first."}), 400

    run_dir = RUNS_DIR / run_id
    if not run_dir.is_dir() or not (run_dir / "weedy_rice_mask.png").is_file():
        return jsonify({"error": "Model 1 outputs not found for this run_id."}), 404

    raw_prescribed = data.get("prescribed_pesticide_l")
    raw_available = data.get("available_pesticide_l")
    if isinstance(raw_prescribed, bool):
        return jsonify({"error": "Prescribed pesticide per acre must be a valid number greater than or equal to 0."}), 400
    try:
        prescribed_pesticide_l = float(raw_prescribed)
    except (TypeError, ValueError):
        return jsonify({"error": "Prescribed pesticide per acre must be a valid number greater than or equal to 0."}), 400
    if not math.isfinite(prescribed_pesticide_l) or prescribed_pesticide_l < 0:
        return jsonify({"error": "Prescribed pesticide per acre must be a valid number greater than or equal to 0."}), 400

    if isinstance(raw_available, bool):
        return jsonify({"error": "Available pesticide in tank must be a valid number from 0 to 16 L."}), 400
    try:
        available_pesticide_l = float(raw_available)
    except (TypeError, ValueError):
        return jsonify({"error": "Available pesticide in tank must be a valid number from 0 to 16 L."}), 400
    if not math.isfinite(available_pesticide_l) or not 0 <= available_pesticide_l <= FIXED_TANK_CAPACITY_L:
        return jsonify({"error": "Available pesticide in tank must be a valid number from 0 to 16 L."}), 400

    effective_budget_l = min(available_pesticide_l, prescribed_pesticide_l)

    try:
        summary = predict_spray_plan(
            run_dir=run_dir,
            tank_capacity_l=FIXED_TANK_CAPACITY_L,
            available_pesticide_l=effective_budget_l,
            output_dir=run_dir,
        )
    except Exception as exc:
        app.logger.exception("Spray planner failed")
        return jsonify({"error": f"Spray planner error: {exc}"}), 500

    summary["run_id"] = run_id
    summary["prescribed_pesticide_l"] = prescribed_pesticide_l
    summary["available_pesticide_l"] = available_pesticide_l
    summary["effective_budget_l"] = effective_budget_l
    summary["remaining_in_tank_l"] = round(max(0.0, available_pesticide_l - summary["total_allocated_pesticide_l"]), 4)
    summary["download_urls"] = {
        "spray_map_png": f"/runs/{run_id}/spray_map.png",
        "spray_grid_csv": f"/runs/{run_id}/spray_grid.csv",
        "spray_plan_json": f"/runs/{run_id}/spray_plan.json",
    }
    return jsonify(summary)


@app.get("/runs/<run_id>/<filename>")
def run_artifact(run_id: str, filename: str):
    if not _is_valid_run_id(run_id):
        return jsonify({"error": "Result not found."}), 404
    if filename not in ALLOWED_ARTIFACTS:
        return jsonify({"error": "Result not found."}), 404
    return send_from_directory(RUNS_DIR / run_id, filename, as_attachment=(filename.endswith((".csv", ".json"))))


@app.errorhandler(413)
def too_large(_error):
    return jsonify({"error": "Image is larger than the 25 MB upload limit."}), 413


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)
