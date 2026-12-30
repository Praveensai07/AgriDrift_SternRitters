"""
Unit & Integration Tests for AgriDrift AI Backend.

Run with:
    pytest tests/test_backend.py -v
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from ml.predict import SprayPredictor
from safety.validation import SafetyConfig, validate_spray_command
from simulation.spray_physics import wind_vector_xz, upwind_unit_xz, evaporation_constant_m2_s
from simulation.particle_model import simulate_mission_droplets
from simulation.deposition import compare_conventional_vs_agridrift


def test_wind_and_upwind_vectors_are_opposite():
    for deg in [0, 45, 90, 180, 270, 359]:
        wx, wz = wind_vector_xz(5.0, deg)
        ux, uz = upwind_unit_xz(deg)
        dot = (wx / 5.0) * ux + (wz / 5.0) * uz
        assert math.isclose(dot, -1.0, abs_tol=1e-6), f"Failed at {deg} deg"


def test_evaporation_decreases_with_humidity():
    k_dry = evaporation_constant_m2_s(25.0)
    k_humid = evaporation_constant_m2_s(90.0)
    k_sat = evaporation_constant_m2_s(100.0)
    assert k_dry > k_humid > k_sat == 0.0


def test_humidity_does_not_change_demo_pressure_directly():
    pred = SprayPredictor()
    low_rh = pred.predict(
        wind_speed_ms=3.0, wind_direction_deg=90.0, drone_height_m=3.0,
        drone_speed_ms=3.5, humidity_pct=25.0, nozzle_type="flat_fan_11002",
    )
    high_rh = pred.predict(
        wind_speed_ms=3.0, wind_direction_deg=90.0, drone_height_m=3.0,
        drone_speed_ms=3.5, humidity_pct=90.0, nozzle_type="flat_fan_11002",
    )
    # Small RF split variance possible, but pressure should not systematically shift with humidity
    assert abs(low_rh["spray_pressure"] - high_rh["spray_pressure"]) < 0.25


def test_mass_balance_and_reproducibility():
    r1 = simulate_mission_droplets(
        wind_speed_ms=4.0, wind_direction_deg=90.0, drone_height_m=3.5,
        drone_speed_ms=3.5, humidity_pct=50.0, spray_angle_deg=22.0,
        spray_yaw_deg=90.0, spray_pressure_bar=2.8, n_particles=1200, seed=123,
    )
    r2 = simulate_mission_droplets(
        wind_speed_ms=4.0, wind_direction_deg=90.0, drone_height_m=3.5,
        drone_speed_ms=3.5, humidity_pct=50.0, spray_angle_deg=22.0,
        spray_yaw_deg=90.0, spray_pressure_bar=2.8, n_particles=1200, seed=123,
    )
    assert r1.mass_balance_error_pct < 0.01
    assert r1.counts == r2.counts
    assert math.isclose(r1.landed_mass_total, r2.landed_mass_total, rel_tol=1e-9)


def test_safety_failsafe_triggers():
    cfg = SafetyConfig(wind_warning_ms=5.0, wind_cutoff_ms=8.0)

    # Normal ALLOW
    ok = validate_spray_command(
        wind_speed_ms=2.5, wind_direction_deg=90.0, drone_height_m=3.0,
        drone_speed_ms=3.0, humidity_pct=60.0, spray_angle_deg=18.0,
        spray_pressure_bar=2.8, nozzle_type="flat_fan_11002", config=cfg,
    )
    assert ok["decision"] == "ALLOW" and ok["spray_permitted"] is True

    # High wind STOP
    stop_wind = validate_spray_command(
        wind_speed_ms=9.5, wind_direction_deg=90.0, drone_height_m=3.0,
        drone_speed_ms=3.0, humidity_pct=60.0, spray_angle_deg=35.0,
        spray_pressure_bar=2.0, nozzle_type="flat_fan_11002", config=cfg,
    )
    assert stop_wind["decision"] == "STOP" and stop_wind["spray_permitted"] is False

    # Out-of-range pressure STOP
    stop_p = validate_spray_command(
        wind_speed_ms=2.0, wind_direction_deg=90.0, drone_height_m=3.0,
        drone_speed_ms=3.0, humidity_pct=60.0, spray_angle_deg=10.0,
        spray_pressure_bar=7.5, nozzle_type="flat_fan_11002", config=cfg,
    )
    assert stop_p["decision"] == "STOP"

    # Missing/NaN sensor STOP
    stop_nan = validate_spray_command(
        wind_speed_ms=float("nan"), wind_direction_deg=90.0, drone_height_m=3.0,
        drone_speed_ms=3.0, humidity_pct=60.0, spray_angle_deg=10.0,
        spray_pressure_bar=2.5, nozzle_type="flat_fan_11002", config=cfg,
    )
    assert stop_nan["decision"] == "STOP"


def test_comparison_structure():
    comp = compare_conventional_vs_agridrift(
        wind_speed_ms=4.5, wind_direction_deg=90.0, drone_height_m=3.5,
        drone_speed_ms=3.5, humidity_pct=55.0, nozzle_type="flat_fan_11002",
        ai_spray_angle_deg=26.0, ai_spray_yaw_deg=90.0, ai_spray_pressure_bar=2.4,
        n_particles=1200, seed=42,
    )
    assert comp["conventional"]["heatmap"]["grid_res"] == 24
    assert comp["agridrift_ai"]["heatmap"]["grid_res"] == 24
    assert comp["provenance"] == "SIMULATED_COMPARISON_DEMO"


if __name__ == "__main__":
    test_wind_and_upwind_vectors_are_opposite()
    test_evaporation_decreases_with_humidity()
    test_humidity_does_not_change_demo_pressure_directly()
    test_mass_balance_and_reproducibility()
    test_safety_failsafe_triggers()
    test_comparison_structure()
    print("ALL 6 BACKEND TEST SUITES PASSED!")
