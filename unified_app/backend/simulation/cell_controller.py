"""
Python Cell-Aware Spray Control & Wind-Compensated Trajectory Planner.

Computes a per-cell lookup table of (target_pressure, base_pitch_deg,
wind_comp_pitch_deg, final_pitch_deg, yaw_deg, displacement_m,
wind_speed_factor, emit_multiplier, cone_opacity, cone_scale, type, spray_mode)
from Model 2 (spray_plan.json) with fallback to Model 1 (results.json).

The React/Three.js frontend fetches this plan once per parameter change and
smoothly interpolates between cells at 60 FPS.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Dict, List, Optional

from simulation.spray_physics import (
    AIR_VISCOSITY,
    CROP_CATALOG,
    DROPLET_DENSITY,
    GRAVITY,
    NOZZLE_CATALOG,
    evaporation_constant_m2_s,
    nozzle_exit_velocity_ms,
    estimate_vmd_um,
    wind_vector_xz,
)


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, float(val)))


def _load_source_cells(run_dir: Optional[Path]) -> tuple[str, str, int, int, List[Dict[str, Any]]]:
    """Load cells from Model 2 spray_plan.json, falling back to Model 1 results.json, else synthetic."""
    if run_dir is not None and run_dir.is_dir():
        spray_plan_path = run_dir / "spray_plan.json"
        if spray_plan_path.is_file():
            try:
                sp = json.loads(spray_plan_path.read_text(encoding="utf-8"))
                raw_cells = sp.get("cells")
                if isinstance(raw_cells, list) and len(raw_cells) > 0:
                    rows = int(sp.get("grid_rows") or 10)
                    cols = int(sp.get("grid_cols") or 10)
                    normalized: List[Dict[str, Any]] = []
                    for c in raw_cells:
                        weed_frac = _clamp(float(c.get("weed_fraction", 0.0)), 0.0, 1.0)
                        crop_frac = _clamp(float(c.get("crop_fraction", 1.0 - weed_frac)), 0.0, 1.0)
                        raw_label = str(c.get("final_label", "")).upper()
                        if raw_label in ("NO_SPRAY", "LOW_SPRAY") or weed_frac >= 0.35:
                            cell_type = "Weed"
                            spray_mode = "low_spray"
                        elif raw_label == "HIGH_SPRAY" and crop_frac >= 0.85:
                            cell_type = "Dense"
                            spray_mode = "high_spray"
                        else:
                            cell_type = "Normal"
                            spray_mode = "normal_spray"
                        normalized.append({
                            "row": int(c.get("row", 0)),
                            "col": int(c.get("col", 0)),
                            "type": cell_type,
                            "spray_mode": spray_mode,
                            "weed_fraction": round(weed_frac, 4),
                            "crop_fraction": round(crop_frac, 4),
                            "source_label_raw": raw_label or spray_mode,
                        })
                    return "model_2", "Model 2 (spray_plan.json)", rows, cols, normalized
            except Exception:
                pass

        results_path = run_dir / "results.json"
        if results_path.is_file():
            try:
                data = json.loads(results_path.read_text(encoding="utf-8"))
                dg = data.get("density_grid") or {}
                raw_cells = dg.get("cells")
                if isinstance(raw_cells, list) and len(raw_cells) > 0:
                    rows = int(dg.get("rows") or 5)
                    cols = int(dg.get("columns") or 5)
                    normalized = []
                    for c in raw_cells:
                        r = int(c.get("row", 0))
                        col = int(c.get("column", c.get("col", 0)))
                        weed_pct = _clamp(float(c.get("weedy_rice_pixel_percentage", 0.0)), 0.0, 100.0)
                        veg_pct = _clamp(float(c.get("rgb_vegetation_proxy_percentage", 0.0)), 0.0, 100.0)
                        if weed_pct >= 35.0:
                            cell_type = "Weed"
                            spray_mode = "low_spray"
                        elif weed_pct < 15.0 and veg_pct >= 85.0:
                            cell_type = "Dense"
                            spray_mode = "high_spray"
                        else:
                            cell_type = "Normal"
                            spray_mode = "normal_spray"
                        normalized.append({
                            "row": r,
                            "col": col,
                            "type": cell_type,
                            "spray_mode": spray_mode,
                            "weed_fraction": round(weed_pct / 100.0, 4),
                            "crop_fraction": round(veg_pct / 100.0, 4),
                            "source_label_raw": f"M1_W{weed_pct:.0f}",
                        })
                    return "model_1", "Model 1 (results.json)", rows, cols, normalized
            except Exception:
                pass

    # Synthetic 10x10 fallback grid
    rows, cols = 10, 10
    synth = [
        {
            "row": r,
            "col": col,
            "type": "Normal",
            "spray_mode": "normal_spray",
            "weed_fraction": 0.0,
            "crop_fraction": 1.0,
            "source_label_raw": "SYNTHETIC",
        }
        for r in range(rows)
        for col in range(cols)
    ]
    return "synthetic", "Synthetic Baseline", rows, cols, synth


def _cell_profile(cell_type: str, nozzle, baseline_pressure: float) -> Dict[str, Any]:
    safe_base = _clamp(baseline_pressure, nozzle.pressure_min_bar, nozzle.pressure_max_bar)
    if cell_type == "Weed":
        return {
            "target_pressure": max(0.5, round(nozzle.pressure_min_bar * 0.72, 2)),
            "base_pitch_deg": 4.0,
            "emit_multiplier": 0.28,
            "cone_opacity": 0.08,
            "cone_scale": 0.62,
        }
    if cell_type == "Dense":
        return {
            "target_pressure": round(_clamp(safe_base * 1.24, nozzle.pressure_min_bar, nozzle.pressure_max_bar), 2),
            "base_pitch_deg": 20.0,
            "emit_multiplier": 1.55,
            "cone_opacity": 0.24,
            "cone_scale": 1.24,
        }
    return {
        "target_pressure": round(safe_base, 2),
        "base_pitch_deg": 12.0,
        "emit_multiplier": 1.0,
        "cone_opacity": 0.14,
        "cone_scale": 1.0,
    }


def _compute_cell_trajectory(
    nozzle,
    pressure_bar: float,
    base_pitch_deg: float,
    wind_speed_ms: float,
    wind_direction_deg: float,
    drone_height_m: float,
    drone_speed_ms: float,
    humidity_pct: float,
    canopy_height_m: float,
    max_tilt_deg: float = 82.0,
) -> Dict[str, float]:
    w_speed = max(0.0, float(wind_speed_ms))
    landing_y = min(canopy_height_m * 0.45, max(0.06, drone_height_m - 0.5))
    drop_h = max(0.4, drone_height_m - 0.34 - landing_y)

    wx, wz = wind_vector_xz(w_speed, wind_direction_deg)
    v_exit = nozzle_exit_velocity_ms(pressure_bar)
    vmd_um = estimate_vmd_um(nozzle, pressure_bar)
    k_evap = evaporation_constant_m2_s(humidity_pct)

    # Approximate droplet fall speed from VMD, reduced under strong crosswind downwash bending
    v_fall_nominal = _clamp(1.2 + (vmd_um / 250.0) * 1.4, 1.0, 4.2)
    v_fall_eff = v_fall_nominal / (1.0 + 0.03 * w_speed)
    v_vert_eff = 0.42 * v_exit + v_fall_eff + 0.25 * GRAVITY * math.sqrt(drop_h / 4.0)
    flight_time_s = drop_h / max(1.8, v_vert_eff)

    # D^2-law evaporation shrinks droplet diameter in dry air
    d0 = vmd_um * 1e-6
    evap_shrink = k_evap * max(flight_time_s, 0.85) * 6.5
    d_mid = math.sqrt(max((30e-6) ** 2, d0 * d0 - evap_shrink))
    tau_relax = (DROPLET_DENSITY * d_mid * d_mid) / (18.0 * AIR_VISCOSITY)

    # Explicit wind-speed aerodynamic drag / downwash-bending factor
    drift_coupling = _clamp(flight_time_s / (flight_time_s + 0.65 * tau_relax + 0.03), 0.32, 0.985)
    wind_speed_factor = 1.0 + 0.08 * w_speed
    humidity_height_factor = (
        1.0 + 0.32 * _clamp((85.0 - humidity_pct) / 65.0, 0.0, 1.0)
    ) * (1.0 + 0.28 * math.sqrt(max(0.5, drop_h) / 3.0))

    disp_x = wx * drift_coupling * wind_speed_factor * humidity_height_factor * flight_time_s
    disp_z = (
        wz * drift_coupling * wind_speed_factor * humidity_height_factor * flight_time_s
        + drone_speed_ms * 0.18 * flight_time_s
    )
    disp_m = math.hypot(disp_x, disp_z)

    horiz_vel_req = disp_m / max(0.18, flight_time_s)
    vert_vel_ref = max(2.0, 0.24 * v_exit + 0.6)
    wind_comp_pitch_deg = math.degrees(math.atan2(horiz_vel_req, vert_vel_ref))
    final_pitch_deg = _clamp(base_pitch_deg + wind_comp_pitch_deg, 0.0, max_tilt_deg)

    yaw_deg = wind_direction_deg % 360.0
    if disp_m > 1e-3:
        comp_x, comp_z = -disp_x, -disp_z
        yaw_deg = math.degrees(math.atan2(comp_x, -comp_z))
        if yaw_deg < 0:
            yaw_deg += 360.0

    return {
        "displacement_m": round(disp_m, 2),
        "flight_time_s": round(flight_time_s, 2),
        "v_fall_ms": round(v_fall_eff, 2),
        "wind_speed_factor": round(wind_speed_factor, 2),
        "wind_comp_pitch_deg": round(wind_comp_pitch_deg, 1),
        "final_pitch_deg": round(final_pitch_deg, 1),
        "yaw_deg": round(yaw_deg, 1),
    }


def compute_cell_control_plan(
    run_dir: Optional[Path],
    wind_speed: float,
    wind_direction: float,
    drone_height: float,
    drone_speed: float,
    humidity: float,
    nozzle_type: str = "flat_fan_11002",
    crop_type: str = "paddy",
    growth_stage: str = "flowering",
    baseline_pressure: Optional[float] = None,
) -> Dict[str, Any]:
    nozzle = NOZZLE_CATALOG.get(nozzle_type) or NOZZLE_CATALOG["flat_fan_11002"]
    crop = CROP_CATALOG.get(crop_type) or CROP_CATALOG["paddy"]
    canopy_h = float(crop["canopy_height_m"].get(growth_stage, 0.85))
    base_p = float(baseline_pressure) if baseline_pressure is not None else float(nozzle.pressure_nominal_bar)

    source, source_label, rows, cols, cells = _load_source_cells(run_dir)

    out_cells: List[Dict[str, Any]] = []
    for c in cells:
        prof = _cell_profile(c["type"], nozzle, base_p)
        traj = _compute_cell_trajectory(
            nozzle=nozzle,
            pressure_bar=prof["target_pressure"],
            base_pitch_deg=prof["base_pitch_deg"],
            wind_speed_ms=wind_speed,
            wind_direction_deg=wind_direction,
            drone_height_m=drone_height,
            drone_speed_ms=drone_speed,
            humidity_pct=humidity,
            canopy_height_m=canopy_h,
        )
        out_cells.append({
            **c,
            **prof,
            **traj,
        })

    return {
        "engine": "PYTHON_CELL_CONTROLLER",
        "source": source,
        "source_label": source_label,
        "rows": rows,
        "cols": cols,
        "wind_speed_factor": round(1.0 + 0.08 * max(0.0, float(wind_speed)), 2),
        "nozzle_type": nozzle.id,
        "baseline_pressure_bar": round(base_p, 2),
        "cells": out_cells,
    }
