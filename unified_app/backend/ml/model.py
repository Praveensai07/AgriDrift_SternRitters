"""
AgriDrift AI - ML Regression Pipeline Builders (Random Forest + Optional XGBoost).

Uses separate tuned regressors wrapped inside scikit-learn Pipelines with ColumnTransformer
so preprocessing is fit strictly on training data (zero data leakage) and RandomForest
tree-level variance gives a direct per-sample uncertainty signal.
"""

from __future__ import annotations

from typing import Tuple, Optional
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import RandomForestRegressor
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from ml.dataset import FEATURE_NUMERIC, FEATURE_CATEGORICAL


def build_preprocessor() -> ColumnTransformer:
    return ColumnTransformer(
        transformers=[
            ("num", StandardScaler(), FEATURE_NUMERIC),
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=False), FEATURE_CATEGORICAL),
        ],
        remainder="drop",
    )


def build_rf_pipelines(random_state: int = 42, n_estimators: int = 160) -> Tuple[Pipeline, Pipeline]:
    """Separate RandomForest pipelines for spray_angle_deg and spray_pressure_bar."""
    angle_pipe = Pipeline(
        steps=[
            ("prep", build_preprocessor()),
            (
                "model",
                RandomForestRegressor(
                    n_estimators=n_estimators,
                    max_depth=18,
                    min_samples_leaf=2,
                    random_state=random_state,
                    n_jobs=-1,
                ),
            ),
        ]
    )
    pressure_pipe = Pipeline(
        steps=[
            ("prep", build_preprocessor()),
            (
                "model",
                RandomForestRegressor(
                    n_estimators=n_estimators,
                    max_depth=18,
                    min_samples_leaf=2,
                    random_state=random_state,
                    n_jobs=-1,
                ),
            ),
        ]
    )
    return angle_pipe, pressure_pipe


def build_xgb_pipelines(random_state: int = 42) -> Optional[Tuple[Pipeline, Pipeline]]:
    """Optional XGBoost comparison pipelines (gracefully returns None if xgboost not installed)."""
    try:
        from xgboost import XGBRegressor  # type: ignore
    except ImportError:
        return None

    def _make():
        return Pipeline(
            steps=[
                ("prep", build_preprocessor()),
                (
                    "model",
                    XGBRegressor(
                        n_estimators=200,
                        max_depth=6,
                        learning_rate=0.07,
                        subsample=0.85,
                        colsample_bytree=0.9,
                        random_state=random_state,
                        n_jobs=1,
                    ),
                ),
            ]
        )

    return _make(), _make()
