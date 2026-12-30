"""
AgriDrift AI - Ground Deposition Grid Binning, Metrics & Mode Comparison Engine.

Computes strictly from simulated droplet landing coordinates:
  - Target zone vs off-target drift mass %
  - Spatial deposition grid heatmap (normalized mass density)
  - Deposition uniformity CV% (lower CV% = more uniform coverage)
  - Target crop coverage % (fraction of target cells receiving >= threshold dose)
  - Estimated spray consumption (L and L/ha)
  - Mission time (s)
"""

from __future__ import annotations

import math
from typing import Dict, List
import numpy as np

from simulation.spray_physics import (
    get_nozzle,
    nozzle_flow_rate_lpm,
    estimate_vmd_um,
    effective_cone_angle_deg,
)
from simulation.particle_model import simulate_mission_droplets


def analyze_deposition(
    sim_result,
    nozzle_type: str,
    spray_pressure_bar: float,
    drone_speed_ms: float,
    field_size_m: float = 20.0,
    domain_size_m: float = 36.0,
    swath_spacing_m: float = 4.0,
    grid_res: int = 24,
) -> Dict:
    """Bin simulated landing coordinates onto domain grid and compute coverage/drift/uniformity."""
    nozzle = get_nozzle(nozzle_type)
    half_field = field_size_m / 2.0
    half_domain = domain_size_m / 2.0

    # Full domain heatmap (captures both target plot and surrounding off-target drift zone)
    edges = np.linspace(-half_domain, half_domain, grid_res + 1)
    heatmap, _, _ = np.histogram2d(
        sim_result.landed_x,
        sim_result.landed_z,
        bins=[edges, edges],
        weights=sim_result.landed_mass_rel * 100.0,  # % of total released mass per cell
    )

    # Determine which cell centers lie inside target field [-half_field, +half_field]^2
    centers = 0.5 * (edges[:-1] + edges[1:])
    xx, zz = np.meshgrid(centers, centers, indexing="ij")
    in_target_cell = (np.abs(xx) <= half_field) & (np.abs(zz) <= half_field)

    # Exact particle-level target vs off-target mass split
    in_target_pt = (np.abs(sim_result.landed_x) <= half_field) & (np.abs(sim_result.landed_z) <= half_field)
    target_mass_pct = float(np.sum(sim_result.landed_mass_rel[in_target_pt]) * 100.0)
    off_target_landed_pct = float(np.sum(sim_result.landed_mass_rel[~in_target_pt]) * 100.0)

    evap_pct = sim_result.evaporated_mass / max(1e-18, sim_result.total_released_mass) * 100.0
    escaped_pct = sim_result.escaped_mass / max(1e-18, sim_result.total_released_mass) * 100.0
    max_time_pct = sim_result.max_time_mass / max(1e-18, sim_result.total_released_mass) * 100.0
    # Combined off-target drift includes landed outside target plot + domain-escaped droplets
    total_drift_pct = off_target_landed_pct + escaped_pct + max_time_pct

    # Uniformity CV% over target cells (safe zero-handling)
    target_cells = heatmap[in_target_cell]
    mean_cell = float(np.mean(target_cells))
    if mean_cell > 1e-9:
        cv_pct = float(np.std(target_cells) / mean_cell * 100.0)
    else:
        cv_pct = 999.0

    # Target coverage %: cells receiving at least 25% of ideal uniform dose across target cells
    ideal_cell_pct = 100.0 / max(1, target_cells.size)
    dose_threshold = 0.25 * ideal_cell_pct
    coverage_pct = float(np.mean(target_cells >= dose_threshold) * 100.0)

    # Cross-wind / X-axis swath profile (mean % mass along Z at each X bin)
    profile_x = np.sum(heatmap, axis=1)
    swath_profile: List[Dict] = []
    for i in range(grid_res):
        swath_profile.append({
            "x_m": round(float(centers[i]), 2),
            "deposition_pct": round(float(profile_x[i]), 3),
            "in_target": bool(abs(centers[i]) <= half_field),
        })

    # Mission flight time & estimated spray liquid consumption
    n_passes = max(2, int(round(field_size_m / swath_spacing_m)))
    pass_len = field_size_m
    turn_len = (n_passes - 1) * swath_spacing_m * 1.4  # modest turn arc allowance
    mission_distance_m = n_passes * pass_len + turn_len
    mission_time_s = mission_distance_m / max(0.5, drone_speed_ms)
    spray_time_s = (n_passes * pass_len) / max(0.5, drone_speed_ms)

    flow_lpm = nozzle_flow_rate_lpm(nozzle, spray_pressure_bar)
    total_liters = flow_lpm * (spray_time_s / 60.0)
    field_area_ha = (field_size_m * field_size_m) / 10000.0
    consumption_l_ha = total_liters / max(1e-6, field_area_ha)

    # Mean horizontal drift displacement for landed droplets (meters from field center proxy)
    mean_vmd_um = estimate_vmd_um(nozzle, spray_pressure_bar)

    return {
        "metrics": {
            "target_deposition_pct": round(target_mass_pct, 2),
            "off_target_drift_pct": round(total_drift_pct, 2),
            "off_target_landed_pct": round(off_target_landed_pct, 2),
            "evaporated_pct": round(evap_pct, 2),
            "escaped_pct": round(escaped_pct + max_time_pct, 2),
            "uniformity_cv_pct": round(cv_pct, 2),
            "coverage_pct": round(coverage_pct, 2),
            "flow_rate_lpm": round(flow_lpm, 3),
            "spray_consumption_l": round(total_liters, 3),
            "spray_consumption_l_ha": round(consumption_l_ha, 1),
            "mission_time_s": round(mission_time_s, 1),
            "vmd_um": round(mean_vmd_um, 1),
            "cone_angle_deg": round(effective_cone_angle_deg(nozzle, spray_pressure_bar), 1),
            "mean_flight_time_s": sim_result.mean_flight_time_s,
            "mass_balance_error_pct": sim_result.mass_balance_error_pct,
        },
        "heatmap": {
            "grid_res": grid_res,
            "domain_size_m": domain_size_m,
            "field_size_m": field_size_m,
            "max_cell_pct": round(float(np.max(heatmap)), 4),
            "cells": np.round(heatmap, 4).tolist(),  # shape [x_idx][z_idx]
        },
        "swath_profile": swath_profile,
        "particle_counts": sim_result.counts,
        "provenance": "SIMULATED_PHYSICS_MODEL_NOT_FIELD_MEASUREMENT",
    }


def compare_conventional_vs_agridrift(
    wind_speed_ms: float,
    wind_direction_deg: float,
    drone_height_m: float,
    drone_speed_ms: float,
    humidity_pct: float,
    nozzle_type: str,
    ai_spray_angle_deg: float,
    ai_spray_yaw_deg: float,
    ai_spray_pressure_bar: float,
    n_particles: int = 3500,
    seed: int = 42,
) -> Dict:
    """
    Run IDENTICAL weather, field, nozzle, initial seed, and duration for:
      - MODE 1: Conventional (fixed 0 deg straight-down nozzle, fixed nominal pressure)
      - MODE 2: AgriDrift AI (predicted counter-wind pitch/yaw & adaptive pressure)
    """
    nozzle = get_nozzle(nozzle_type)

    # Identical seed ensures paired Monte-Carlo comparison fairness
    conv_sim = simulate_mission_droplets(
        wind_speed_ms=wind_speed_ms,
        wind_direction_deg=wind_direction_deg,
        drone_height_m=drone_height_m,
        drone_speed_ms=drone_speed_ms,
        humidity_pct=humidity_pct,
        spray_angle_deg=0.0,
        spray_yaw_deg=0.0,
        spray_pressure_bar=nozzle.pressure_nominal_bar,
        nozzle_type=nozzle_type,
        n_particles=n_particles,
        seed=seed,
    )
    conv_analysis = analyze_deposition(
        conv_sim,
        nozzle_type=nozzle_type,
        spray_pressure_bar=nozzle.pressure_nominal_bar,
        drone_speed_ms=drone_speed_ms,
    )

    ai_sim = simulate_mission_droplets(
        wind_speed_ms=wind_speed_ms,
        wind_direction_deg=wind_direction_deg,
        drone_height_m=drone_height_m,
        drone_speed_ms=drone_speed_ms,
        humidity_pct=humidity_pct,
        spray_angle_deg=ai_spray_angle_deg,
        spray_yaw_deg=ai_spray_yaw_deg,
        spray_pressure_bar=ai_spray_pressure_bar,
        nozzle_type=nozzle_type,
        n_particles=n_particles,
        seed=seed,
    )
    ai_analysis = analyze_deposition(
        ai_sim,
        nozzle_type=nozzle_type,
        spray_pressure_bar=ai_spray_pressure_bar,
        drone_speed_ms=drone_speed_ms,
    )

    cm = conv_analysis["metrics"]
    am = ai_analysis["metrics"]

    return {
        "provenance": "SIMULATED_COMPARISON_DEMO",
        "disclaimer": (
            "All values are produced by a simplified Lagrangian physics simulator using illustrative "
            "nozzle parameters and identical seeded initial conditions. They are NOT experimentally "
            "measured field results."
        ),
        "conditions": {
            "wind_speed_ms": wind_speed_ms,
            "wind_direction_deg": wind_direction_deg,
            "drone_height_m": drone_height_m,
            "drone_speed_ms": drone_speed_ms,
            "humidity_pct": humidity_pct,
            "nozzle_type": nozzle_type,
            "n_particles": n_particles,
            "seed": seed,
        },
        "conventional": {
            "settings": {
                "spray_angle_deg": 0.0,
                "spray_yaw_deg": 0.0,
                "spray_pressure_bar": nozzle.pressure_nominal_bar,
            },
            **conv_analysis,
        },
        "agridrift_ai": {
            "settings": {
                "spray_angle_deg": round(ai_spray_angle_deg, 2),
                "spray_yaw_deg": round(ai_spray_yaw_deg, 2),
                "spray_pressure_bar": round(ai_spray_pressure_bar, 2),
            },
            **ai_analysis,
        },
        "deltas_ai_minus_conventional": {
            "target_deposition_pct_pts": round(am["target_deposition_pct"] - cm["target_deposition_pct"], 2),
            "off_target_drift_pct_pts": round(am["off_target_drift_pct"] - cm["off_target_drift_pct"], 2),
            "uniformity_cv_pct_pts": round(am["uniformity_cv_pct"] - cm["uniformity_cv_pct"], 2),
            "coverage_pct_pts": round(am["coverage_pct"] - cm["coverage_pct"], 2),
            "consumption_l_ha_diff": round(am["spray_consumption_l_ha"] - cm["spray_consumption_l_ha"], 1),
            "mission_time_s_diff": round(am["mission_time_s"] - cm["mission_time_s"], 1),
        },
    }
