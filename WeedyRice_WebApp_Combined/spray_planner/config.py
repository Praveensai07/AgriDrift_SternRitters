from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
MODELS_DIR = PROJECT_ROOT / "models"
CLASSIFIER_PATH = MODELS_DIR / "spray_priority_classifier.joblib"
REGRESSOR_PATH = MODELS_DIR / "spray_volume_regressor.joblib"
METRICS_PATH = MODELS_DIR / "training_metrics.json"

DEFAULT_GRID_ROWS = 10
DEFAULT_GRID_COLS = 10

# Spray priority classes
# Following AgriDrift domain rule:
#   - Full crop (low/no weedy rice)  -> HIGH_SPRAY
#   - Light weed / mostly crop       -> MEDIUM_SPRAY
#   - Heavy weed                     -> LOW_SPRAY
#   - Very heavy weed / empty tank   -> NO_SPRAY
CLASS_LABELS = {
    0: "NO_SPRAY",
    1: "LOW_SPRAY",
    2: "MEDIUM_SPRAY",
    3: "HIGH_SPRAY",
}

# Nominal full-rate spray volume per grid cell in liters (e.g. 0.12 L per cell -> 12 L for 100 cells)
NOMINAL_HIGH_DOSE_L = 0.12
NOMINAL_MEDIUM_DOSE_L = 0.06
NOMINAL_LOW_DOSE_L = 0.02
NOMINAL_NO_SPRAY_DOSE_L = 0.0

CLASS_NOMINAL_DOSE = {
    0: NOMINAL_NO_SPRAY_DOSE_L,
    1: NOMINAL_LOW_DOSE_L,
    2: NOMINAL_MEDIUM_DOSE_L,
    3: NOMINAL_HIGH_DOSE_L,
}

FEATURE_COLUMNS = [
    "weed_fraction",
    "crop_fraction",
    "density_intensity",
    "neighbor_weed_mean",
    "edge_gradient",
    "field_mean_weed",
    "tank_capacity_l",
    "available_pesticide_l",
    "tank_fill_ratio",
    "pesticide_per_cell_l",
]
