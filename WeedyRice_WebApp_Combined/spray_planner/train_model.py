import json
import tempfile
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor
from sklearn.metrics import accuracy_score, f1_score, classification_report, mean_absolute_error, r2_score
from sklearn.model_selection import train_test_split

from .config import (
    MODELS_DIR,
    CLASSIFIER_PATH,
    REGRESSOR_PATH,
    METRICS_PATH,
    CLASS_LABELS,
    NOMINAL_HIGH_DOSE_L,
    NOMINAL_MEDIUM_DOSE_L,
    NOMINAL_LOW_DOSE_L,
    NOMINAL_NO_SPRAY_DOSE_L,
    DEFAULT_GRID_ROWS,
    DEFAULT_GRID_COLS,
)
from .data_generator import generate_run_folder
from .feature_engineering import extract_grid_features, get_feature_matrix


def _assign_ground_truth(df: pd.DataFrame) -> pd.DataFrame:
    '''
    Domain-aligned spray labeling rule:
      - Full crop (very low weed) -> HIGH_SPRAY (3)
      - Light weed / mostly crop  -> MEDIUM_SPRAY (2)
      - Heavy weed                -> LOW_SPRAY (1)
      - Very heavy weed OR empty tank -> NO_SPRAY (0)
    Tank availability tightens thresholds slightly so limited pesticide is saved for clean crop.
    '''
    out = df.copy()
    weed = out["weed_fraction"].to_numpy()
    fill = out["tank_fill_ratio"].to_numpy()
    avail = out["available_pesticide_l"].to_numpy()

    # Effective scarcity factor: lower fill -> stricter weed cutoff to conserve tank
    scarcity_shift = (1.0 - fill) * 0.12
    high_cut = np.clip(0.18 - scarcity_shift, 0.06, 0.18)
    med_cut = np.clip(0.45 - scarcity_shift, 0.22, 0.45)
    low_cut = np.clip(0.75 - scarcity_shift, 0.50, 0.75)

    cls = np.zeros(len(out), dtype=int)
    dose = np.full(len(out), NOMINAL_NO_SPRAY_DOSE_L, dtype=float)

    for i in range(len(out)):
        if avail[i] <= 0.01:
            cls[i] = 0
            dose[i] = NOMINAL_NO_SPRAY_DOSE_L
        elif weed[i] <= high_cut[i]:
            cls[i] = 3
            dose[i] = NOMINAL_HIGH_DOSE_L * (0.85 + 0.15 * fill[i])
        elif weed[i] <= med_cut[i]:
            cls[i] = 2
            dose[i] = NOMINAL_MEDIUM_DOSE_L * (0.80 + 0.20 * fill[i])
        elif weed[i] <= low_cut[i]:
            cls[i] = 1
            dose[i] = NOMINAL_LOW_DOSE_L * (0.75 + 0.25 * fill[i])
        else:
            cls[i] = 0
            dose[i] = NOMINAL_NO_SPRAY_DOSE_L

    out["spray_class"] = cls
    out["target_dose_l"] = dose
    return out


def build_training_dataset(n_runs: int = 80, seed: int = 2026) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    scenarios = ["clean", "light", "mixed", "heavy"]
    frames = []

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        for i in range(n_runs):
            scen = scenarios[i % len(scenarios)]
            run_dir = generate_run_folder(
                tmp_path,
                run_id=f"train_run_{i:03d}",
                scenario=scen,
                seed=seed + i,
                grid_rows=DEFAULT_GRID_ROWS,
                grid_cols=DEFAULT_GRID_COLS,
            )
            tank_cap = float(rng.choice([10.0, 12.0, 15.0, 20.0]))
            fill_ratio = float(rng.uniform(0.05, 1.0))
            avail = round(tank_cap * fill_ratio, 2)
            # Include a few near-empty tank cases
            if i % 19 == 0:
                avail = 0.0

            df = extract_grid_features(run_dir, tank_cap, avail)
            df["run_id"] = f"train_run_{i:03d}"
            frames.append(_assign_ground_truth(df))

    return pd.concat(frames, ignore_index=True)


def train_and_save(n_runs: int = 80, seed: int = 2026) -> dict:
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    dataset = build_training_dataset(n_runs=n_runs, seed=seed)

    X = get_feature_matrix(dataset)
    y_cls = dataset["spray_class"].to_numpy()
    y_reg = dataset["target_dose_l"].to_numpy()

    X_train, X_test, y_cls_train, y_cls_test, y_reg_train, y_reg_test = train_test_split(
        X, y_cls, y_reg, test_size=0.2, random_state=seed, stratify=y_cls
    )

    clf = RandomForestClassifier(
        n_estimators=200,
        max_depth=14,
        random_state=seed,
        n_jobs=-1,
        class_weight="balanced_subsample",
    )
    clf.fit(X_train, y_cls_train)

    reg = RandomForestRegressor(
        n_estimators=200,
        max_depth=14,
        random_state=seed,
        n_jobs=-1,
    )
    reg.fit(X_train, y_reg_train)

    y_cls_pred = clf.predict(X_test)
    y_reg_pred = reg.predict(X_test)

    acc = float(accuracy_score(y_cls_test, y_cls_pred))
    macro_f1 = float(f1_score(y_cls_test, y_cls_pred, average="macro"))
    mae = float(mean_absolute_error(y_reg_test, y_reg_pred))
    r2 = float(r2_score(y_reg_test, y_reg_pred))

    report = classification_report(
        y_cls_test,
        y_cls_pred,
        target_names=[CLASS_LABELS[i] for i in sorted(CLASS_LABELS.keys())],
        output_dict=True,
    )

    joblib.dump(clf, CLASSIFIER_PATH)
    joblib.dump(reg, REGRESSOR_PATH)

    metrics = {
        "n_runs": n_runs,
        "n_samples": int(len(dataset)),
        "classifier": {
            "accuracy": round(acc, 4),
            "macro_f1": round(macro_f1, 4),
            "per_class": report,
        },
        "regressor": {
            "mae_liters_per_cell": round(mae, 5),
            "r2": round(r2, 4),
        },
    }
    METRICS_PATH.write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    return metrics


if __name__ == "__main__":
    m = train_and_save()
    print(json.dumps(m, indent=2))
