import numpy as np
import pandas as pd

from .config import CLASS_LABELS


def apply_tank_constraint(df: pd.DataFrame, available_pesticide_l: float) -> pd.DataFrame:
    '''
    Enforce drone tank budget:
      - Sort cells by priority class (HIGH_SPRAY first), then highest crop_fraction.
      - Allocate predicted spray volume until available_pesticide_l is exhausted.
      - Remaining cells get allocated_dose_l = 0.0 and final_class = NO_SPRAY.
    '''
    result = df.copy()
    budget = max(0.0, float(available_pesticide_l))

    if budget <= 0.0:
        result["allocated_dose_l"] = 0.0
        result["final_class"] = 0
        result["final_label"] = CLASS_LABELS[0]
        result["budget_limited"] = True
        return result

    order = result.sort_values(
        by=["pred_class", "crop_fraction", "pred_dose_l"],
        ascending=[False, False, False],
    ).index.tolist()

    remaining = budget
    allocated = np.zeros(len(result), dtype=float)
    final_cls = np.zeros(len(result), dtype=int)
    budget_limited = np.zeros(len(result), dtype=bool)

    for idx in order:
        raw_dose = max(0.0, float(result.at[idx, "pred_dose_l"]))
        raw_cls = int(result.at[idx, "pred_class"])
        if raw_cls == 0 or raw_dose <= 0.0:
            allocated[idx] = 0.0
            final_cls[idx] = 0
            continue

        if remaining >= raw_dose:
            allocated[idx] = raw_dose
            final_cls[idx] = raw_cls
            remaining -= raw_dose
        elif remaining > 0.002:
            allocated[idx] = remaining
            final_cls[idx] = 1  # partial dose -> LOW_SPRAY
            budget_limited[idx] = True
            remaining = 0.0
        else:
            allocated[idx] = 0.0
            final_cls[idx] = 0
            budget_limited[idx] = True

    result["allocated_dose_l"] = np.round(allocated, 5)
    result["final_class"] = final_cls
    result["final_label"] = [CLASS_LABELS[c] for c in final_cls]
    result["budget_limited"] = budget_limited
    return result
