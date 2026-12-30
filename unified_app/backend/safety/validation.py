"""
AgriDrift AI - Configurable Safety Validation & Fail-Safe Cutoff Module.

NOTE:
    This module does NOT invent universal safe pesticide spraying limits.
    Every operating bound is explicitly configurable per nozzle calibration datasheet,
    crop type, chemical product label, and local aviation regulations.
    All hardware actuation is prohibited in this simulation prototype.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, asdict
from typing import Dict, List, Optional

from simulation.spray_physics import get_nozzle


@dataclass
class SafetyConfig:
    """Configurable operating safety envelope (simulation values, operator-editable)."""
    wind_warning_ms: float = 5.0          # Caution threshold (m/s)
    wind_cutoff_ms: float = 8.0           # Fail-safe STOP threshold (m/s)
    pressure_min_bar: Optional[float] = None  # Defaults to selected nozzle rated min
    pressure_max_bar: Optional[float] = None  # Defaults to selected nozzle rated max
    angle_min_deg: float = 0.0
    angle_max_deg: Optional[float] = None     # Defaults to selected nozzle mechanical limit
    max_drone_height_m: float = 8.0       # Caution/stop height ceiling (configurable)
    max_angle_uncertainty_deg: float = 6.0  # RF ensemble std caution threshold
    max_pressure_uncertainty_bar: float = 0.65

    def to_dict(self) -> Dict:
        return asdict(self)


def _is_valid_finite(val) -> bool:
    try:
        f = float(val)
        return math.isfinite(f)
    except (TypeError, ValueError):
        return False


def validate_spray_command(
    *,
    wind_speed_ms: float,
    wind_direction_deg: float,
    drone_height_m: float,
    drone_speed_ms: float,
    humidity_pct: float,
    spray_angle_deg: float,
    spray_pressure_bar: float,
    nozzle_type: str = "flat_fan_11002",
    angle_std_deg: Optional[float] = None,
    pressure_std_bar: Optional[float] = None,
    ood_flags: Optional[List[str]] = None,
    config: Optional[SafetyConfig] = None,
) -> Dict:
    """
    Validate sensor inputs, model outputs, nozzle limits, and OOD/uncertainty flags.

    Returns:
        dict with keys:
          - decision: "ALLOW" | "WARNING" | "STOP"
          - spray_permitted: bool
          - status: "ACTIVE" | "WARNING" | "STOPPED"
          - warnings: list[str]
          - reasons: list[str]
          - limits_used: dict (explicit transparency of active configurable bounds)
    """
    cfg = config or SafetyConfig()
    warnings: List[str] = []
    stop_reasons: List[str] = []

    # 1. Validate nozzle catalog entry
    try:
        nozzle = get_nozzle(nozzle_type)
    except ValueError as exc:
        return {
            "decision": "STOP",
            "spray_permitted": False,
            "status": "STOPPED",
            "warnings": [str(exc)],
            "reasons": [f"Invalid nozzle configuration: {exc}"],
            "limits_used": cfg.to_dict(),
        }

    p_min = cfg.pressure_min_bar if cfg.pressure_min_bar is not None else nozzle.pressure_min_bar
    p_max = cfg.pressure_max_bar if cfg.pressure_max_bar is not None else nozzle.pressure_max_bar
    a_min = cfg.angle_min_deg
    a_max = cfg.angle_max_deg if cfg.angle_max_deg is not None else nozzle.max_gimbal_angle_deg

    # 2. Missing / non-finite / invalid sensor checks (SRS FR-037, NFR-015)
    numeric_checks = {
        "wind_speed_ms": wind_speed_ms,
        "wind_direction_deg": wind_direction_deg,
        "drone_height_m": drone_height_m,
        "drone_speed_ms": drone_speed_ms,
        "humidity_pct": humidity_pct,
        "spray_angle_deg": spray_angle_deg,
        "spray_pressure_bar": spray_pressure_bar,
    }
    for name, val in numeric_checks.items():
        if val is None or not _is_valid_finite(val):
            stop_reasons.append(f"Missing or non-finite value detected for '{name}'.")

    if stop_reasons:
        return {
            "decision": "STOP",
            "spray_permitted": False,
            "status": "STOPPED",
            "warnings": stop_reasons.copy(),
            "reasons": stop_reasons,
            "limits_used": {
                **cfg.to_dict(),
                "effective_pressure_min_bar": p_min,
                "effective_pressure_max_bar": p_max,
                "effective_angle_min_deg": a_min,
                "effective_angle_max_deg": a_max,
            },
        }

    # 3. Physical sensor range checks
    if wind_speed_ms < 0:
        stop_reasons.append(f"Invalid negative wind speed ({wind_speed_ms} m/s).")
    if drone_height_m <= 0:
        stop_reasons.append(f"Invalid drone height ({drone_height_m} m); must be > 0 m.")
    if drone_speed_ms < 0:
        stop_reasons.append(f"Invalid negative drone speed ({drone_speed_ms} m/s).")
    if not (0.0 <= humidity_pct <= 100.0):
        stop_reasons.append(f"Humidity {humidity_pct}% outside valid [0, 100]% range.")

    # 4. Configurable wind operating limits (also respects nozzle illustrative recommendation)
    effective_wind_warn = min(cfg.wind_warning_ms, nozzle.recommended_wind_max_ms)
    if wind_speed_ms > cfg.wind_cutoff_ms:
        stop_reasons.append(
            f"Wind speed {wind_speed_ms:.1f} m/s exceeds configured cutoff limit "
            f"({cfg.wind_cutoff_ms:.1f} m/s). Fail-safe spray STOP triggered."
        )
    elif wind_speed_ms > effective_wind_warn:
        warnings.append(
            f"Elevated wind speed {wind_speed_ms:.1f} m/s exceeds caution threshold "
            f"({effective_wind_warn:.1f} m/s for {nozzle.name}). Drift risk increased."
        )

    # 5. Nozzle pressure bounds
    if spray_pressure_bar < p_min or spray_pressure_bar > p_max:
        stop_reasons.append(
            f"Predicted pressure {spray_pressure_bar:.2f} bar is outside configured nozzle limits "
            f"[{p_min:.2f}, {p_max:.2f}] bar for {nozzle.name}."
        )

    # 6. Gimbal spray angle bounds
    if spray_angle_deg < a_min or spray_angle_deg > a_max:
        stop_reasons.append(
            f"Predicted nozzle angle {spray_angle_deg:.1f}° is outside mechanical gimbal limits "
            f"[{a_min:.1f}°, {a_max:.1f}°]."
        )

    # 7. Height advisory
    if drone_height_m > cfg.max_drone_height_m:
        warnings.append(
            f"Drone height {drone_height_m:.1f} m exceeds configured advisory ceiling "
            f"({cfg.max_drone_height_m:.1f} m); evaporation and drift exposure rise sharply."
        )

    # 8. Humidity evaporation advisory
    if humidity_pct < 35.0:
        warnings.append(
            f"Low relative humidity ({humidity_pct:.0f}%): elevated droplet evaporation risk in simulation."
        )

    # 9. Out-of-distribution & ML uncertainty checks
    if ood_flags:
        for flag in ood_flags:
            warnings.append(f"Out-of-distribution input: {flag}")

    if angle_std_deg is not None and _is_valid_finite(angle_std_deg) and angle_std_deg > cfg.max_angle_uncertainty_deg:
        warnings.append(
            f"High ML angle prediction uncertainty (±{angle_std_deg:.2f}° > {cfg.max_angle_uncertainty_deg:.1f}°)."
        )
    if (
        pressure_std_bar is not None
        and _is_valid_finite(pressure_std_bar)
        and pressure_std_bar > cfg.max_pressure_uncertainty_bar
    ):
        warnings.append(
            f"High ML pressure prediction uncertainty (±{pressure_std_bar:.2f} bar > "
            f"{cfg.max_pressure_uncertainty_bar:.2f} bar)."
        )

    if stop_reasons:
        decision = "STOP"
        spray_permitted = False
        status = "STOPPED"
        all_messages = stop_reasons + warnings
    elif warnings:
        decision = "WARNING"
        spray_permitted = True
        status = "WARNING"
        all_messages = warnings
    else:
        decision = "ALLOW"
        spray_permitted = True
        status = "ACTIVE"
        all_messages = []

    return {
        "decision": decision,
        "spray_permitted": spray_permitted,
        "status": status,
        "warnings": all_messages,
        "reasons": stop_reasons if stop_reasons else warnings,
        "limits_used": {
            "wind_warning_ms": effective_wind_warn,
            "wind_cutoff_ms": cfg.wind_cutoff_ms,
            "effective_pressure_min_bar": p_min,
            "effective_pressure_max_bar": p_max,
            "effective_angle_min_deg": a_min,
            "effective_angle_max_deg": a_max,
            "max_drone_height_m": cfg.max_drone_height_m,
            "note": "Configurable simulation thresholds — NOT universal pesticide safety certification.",
        },
    }
