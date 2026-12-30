"""
AgriDrift AI - Simplified Physics Constants, Nozzle Calibration Catalog & Drag/Evaporation Helpers.

COORDINATE CONVENTION (shared identically with React/Three.js frontend):
    +X = East
    -Z = North
    +Z = South
    +Y = Up (altitude above crop canopy reference plane y = 0)

WIND DIRECTION CONVENTION (Meteorological):
    wind_direction_deg is the bearing FROM which the wind blows, clockwise from North:
      0 deg   = from North -> blows toward South (+Z)
      90 deg  = from East  -> blows toward West  (-X)
      180 deg = from South -> blows toward North (-Z)
      270 deg = from West  -> blows toward East  (+X)

    Therefore:
      air_velocity_xz = speed * (-sin(rad), +cos(rad))
      upwind_unit_xz  = (+sin(rad), -cos(rad))

    The 2-axis gimbal nozzle tilts FROM straight down (-Y) TOWARD the upwind direction
    by `spray_angle_deg` (pitch magnitude in [0, 45] deg) at azimuth `spray_yaw_deg`
    (= wind_direction_deg, pointing into the oncoming wind).

IMPORTANT DISCLAIMER:
    All nozzle curves, downwash profiles, and droplet evaporation coefficients here are
    ILLUSTRATIVE ENGINEERING APPROXIMATIONS for simulation and hackathon demonstration only.
    They are NOT certified manufacturer datasheets or validated real-world pesticide controllers.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, asdict
from typing import Dict, Tuple
import numpy as np

# Physical constants (SI units, ~25 C sea-level dry air)
GRAVITY = 9.81          # m/s^2
AIR_DENSITY = 1.184     # kg/m^3 at ~25 C
AIR_VISCOSITY = 1.849e-5  # Pa*s (dynamic viscosity)
DROPLET_DENSITY = 997.0 # kg/m^3 (water-based spray carrier)
DEFAULT_TEMP_C = 28.0   # C (typical warm agricultural field condition)


@dataclass(frozen=True)
class NozzleSpec:
    """Calibrated (illustrative) nozzle parameters for simulation."""
    id: str
    name: str
    category: str
    description: str
    pressure_min_bar: float
    pressure_max_bar: float
    pressure_nominal_bar: float
    flow_ref_lpm: float          # L/min at pressure_nominal_bar
    spray_cone_angle_deg: float  # Full cone/fan half-to-half illustrative angle at nominal P
    vmd_ref_um: float            # Volume Median Diameter (Dv0.5) at pressure_nominal_bar (microns)
    dv01_ratio: float            # Dv0.1 / Dv0.5 illustrative spread ratio
    dv09_ratio: float            # Dv0.9 / Dv0.5 illustrative spread ratio
    pressure_width_sensitivity: float  # Illustrative cone change deg/bar (NOT monotonic universal rule!)
    max_gimbal_angle_deg: float  # Mechanical limit for simulation safety validation
    recommended_wind_max_ms: float  # Illustrative nozzle operating ceiling (configurable!)
    notes: str

    def to_dict(self) -> Dict:
        return asdict(self)


# Note on pressure_width_sensitivity:
# Air-induction & drift-reduction nozzles often stabilize fan angle across pressure,
# while hollow-cone nozzles behave non-linearly. Users should replace these illustrative
# entries with measured manufacturer/lab nozzle datasheets before field use.
NOZZLE_CATALOG: Dict[str, NozzleSpec] = {
    "flat_fan_11002": NozzleSpec(
        id="flat_fan_11002",
        name="Flat Fan 11002 (Standard)",
        category="Standard Flat Fan",
        description="General-purpose medium-to-fine droplet nozzle; wider fan, moderate drift sensitivity.",
        pressure_min_bar=1.5,
        pressure_max_bar=4.0,
        pressure_nominal_bar=3.0,
        flow_ref_lpm=0.80,
        spray_cone_angle_deg=55.0,
        vmd_ref_um=210.0,
        dv01_ratio=0.52,
        dv09_ratio=1.65,
        pressure_width_sensitivity=2.5,
        max_gimbal_angle_deg=45.0,
        recommended_wind_max_ms=5.0,
        notes="Illustrative standard flat-fan parameters; replace with measured datasheet for real trials.",
    ),
    "air_induction_11003": NozzleSpec(
        id="air_induction_11003",
        name="Air Induction 11003 (Low-Drift)",
        category="Air Induction",
        description="Coarser air-filled droplets designed to resist horizontal wind drift at higher pressures.",
        pressure_min_bar=2.0,
        pressure_max_bar=5.0,
        pressure_nominal_bar=3.5,
        flow_ref_lpm=1.20,
        spray_cone_angle_deg=50.0,
        vmd_ref_um=390.0,
        dv01_ratio=0.60,
        dv09_ratio=1.55,
        pressure_width_sensitivity=0.8,
        max_gimbal_angle_deg=45.0,
        recommended_wind_max_ms=7.5,
        notes="Illustrative air-induction curve; fan angle stays relatively stable across rated pressure band.",
    ),
    "drift_reduction_dg": NozzleSpec(
        id="drift_reduction_dg",
        name="Drift Reduction DG-11002",
        category="Drift Reduction",
        description="Pre-orifice design reducing fine driftable droplet fraction (<150 um) across moderate winds.",
        pressure_min_bar=1.5,
        pressure_max_bar=4.0,
        pressure_nominal_bar=2.8,
        flow_ref_lpm=0.78,
        spray_cone_angle_deg=48.0,
        vmd_ref_um=310.0,
        dv01_ratio=0.58,
        dv09_ratio=1.58,
        pressure_width_sensitivity=1.0,
        max_gimbal_angle_deg=45.0,
        recommended_wind_max_ms=6.5,
        notes="Illustrative pre-orifice drift-reduction parameters.",
    ),
    "hollow_cone_txr": NozzleSpec(
        id="hollow_cone_txr",
        name="Hollow Cone TXR-8002",
        category="Hollow Cone",
        description="Finer droplets for dense canopy penetration; highest wind-drift susceptibility.",
        pressure_min_bar=2.0,
        pressure_max_bar=6.0,
        pressure_nominal_bar=4.0,
        flow_ref_lpm=0.92,
        spray_cone_angle_deg=44.0,
        vmd_ref_um=165.0,
        dv01_ratio=0.48,
        dv09_ratio=1.72,
        pressure_width_sensitivity=-0.6,  # Non-monotonic/narrowing caveat at high pressure (illustrative)
        max_gimbal_angle_deg=40.0,
        recommended_wind_max_ms=4.0,
        notes="Illustrative hollow-cone behavior; higher pressure does NOT guarantee wider swath.",
    ),
}

CROP_CATALOG: Dict[str, Dict] = {
    "paddy": {
        "name": "Paddy Rice",
        "canopy_height_m": {"vegetative": 0.45, "flowering": 0.85, "maturity": 1.05},
        "target_rate_l_ha": 180.0,  # Illustrative high-density reference from DriftGuard PRD (50-240 L/ha)
    },
    "wheat": {
        "name": "Wheat",
        "canopy_height_m": {"vegetative": 0.35, "flowering": 0.75, "maturity": 0.90},
        "target_rate_l_ha": 140.0,
    },
    "cotton": {
        "name": "Cotton",
        "canopy_height_m": {"vegetative": 0.60, "flowering": 1.10, "maturity": 1.35},
        "target_rate_l_ha": 200.0,
    },
    "redgram": {
        "name": "Redgram (Pigeon Pea)",
        "canopy_height_m": {"vegetative": 0.65, "flowering": 1.25, "maturity": 1.50},
        "target_rate_l_ha": 160.0,
    },
}

GROWTH_STAGES = ("vegetative", "flowering", "maturity")


def get_nozzle(nozzle_type: str) -> NozzleSpec:
    if nozzle_type not in NOZZLE_CATALOG:
        raise ValueError(f"Unknown nozzle_type '{nozzle_type}'. Valid: {list(NOZZLE_CATALOG.keys())}")
    return NOZZLE_CATALOG[nozzle_type]


def wind_vector_xz(wind_speed_ms: float, wind_direction_deg: float) -> Tuple[float, float]:
    """Convert meteorological wind (FROM bearing deg, CW from North) to (vx, vz) travel vector."""
    rad = math.radians(wind_direction_deg % 360.0)
    vx = -wind_speed_ms * math.sin(rad)
    vz = wind_speed_ms * math.cos(rad)
    return vx, vz


def upwind_unit_xz(wind_direction_deg: float) -> Tuple[float, float]:
    """Horizontal unit vector pointing INTO the incoming wind (for gimbal counter-tilt)."""
    rad = math.radians(wind_direction_deg % 360.0)
    return math.sin(rad), -math.cos(rad)


def nozzle_flow_rate_lpm(nozzle: NozzleSpec, pressure_bar: float) -> float:
    """Orifice flow law: Q = Q_ref * sqrt(P / P_ref) (L/min)."""
    p = max(0.1, float(pressure_bar))
    return nozzle.flow_ref_lpm * math.sqrt(p / nozzle.pressure_nominal_bar)


def nozzle_exit_velocity_ms(pressure_bar: float, discharge_coeff: float = 0.72) -> float:
    """Bernoulli orifice exit speed: v = Cd * sqrt(2 * dP / rho_liquid) (m/s)."""
    delta_p_pa = max(1000.0, float(pressure_bar) * 1.0e5)
    return discharge_coeff * math.sqrt(2.0 * delta_p_pa / DROPLET_DENSITY)


def estimate_vmd_um(nozzle: NozzleSpec, pressure_bar: float) -> float:
    """
    Illustrative empirical power-law VMD scaling with pressure:
        VMD = VMD_ref * (P / P_ref)^(-0.28)
    Higher pressure generally breaks the liquid sheet into smaller droplets (finer VMD).
    """
    p = max(0.5, float(pressure_bar))
    vmd = nozzle.vmd_ref_um * ((p / nozzle.pressure_nominal_bar) ** (-0.28))
    return float(np.clip(vmd, 80.0, 650.0))


def effective_cone_angle_deg(nozzle: NozzleSpec, pressure_bar: float) -> float:
    """Illustrative calibrated spray cone/fan angle (clamped safely to avoid unphysical shapes)."""
    delta_p = float(pressure_bar) - nozzle.pressure_nominal_bar
    angle = nozzle.spray_cone_angle_deg + nozzle.pressure_width_sensitivity * delta_p
    return float(np.clip(angle, 24.0, 72.0))


def drag_coefficient_schiller_naumann(re: np.ndarray | float) -> np.ndarray | float:
    """
    Schiller-Naumann spherical droplet drag correlation (valid ~ Re < 1000):
        C_D = (24 / Re) * (1 + 0.15 * Re^0.687)  for Re <= 1000
        C_D = 0.44                                for Re > 1000
    """
    re_arr = np.asarray(re, dtype=np.float64)
    re_safe = np.maximum(re_arr, 1e-6)
    cd = np.where(
        re_safe <= 1000.0,
        (24.0 / re_safe) * (1.0 + 0.15 * np.power(re_safe, 0.687)),
        0.44,
    )
    return float(cd) if np.ndim(re) == 0 else cd


def evaporation_constant_m2_s(relative_humidity_pct: float, temp_c: float = DEFAULT_TEMP_C) -> float:
    """
    Simplified D^2-law evaporation rate constant K (m^2/s) for illustrative water droplets:
        D(t)^2 = max(0, D_0^2 - K * t)
    Driven by wet-bulb vapor pressure deficit approximation scaled by (1 - RH/100).
    At RH = 100% (saturated air), evaporation approaches 0.
    """
    rh = float(np.clip(relative_humidity_pct, 5.0, 100.0))
    # Rough thermal scaling factor around 25 C (saturated vapor pressure proxy)
    es_kpa = 0.6108 * math.exp((17.27 * temp_c) / (temp_c + 237.3))
    vpd_kpa = es_kpa * (1.0 - rh / 100.0)
    # Calibrated illustrative coefficient so 200 um droplet loses noticeable diameter over ~2s at low RH
    k_val = 2.2e-9 * vpd_kpa
    return max(0.0, k_val)


def downwash_velocity_y(rel_x: np.ndarray, rel_y: np.ndarray, rel_z: np.ndarray, drone_height_m: float) -> np.ndarray:
    """
    Simplified downward rotor-wake velocity profile (m/s, negative = downward).
    Approximates a decaying Gaussian jet beneath the quadcopter body (NOT full OpenFOAM CFD).
    """
    # Only applies below the drone (rel_y <= 0)
    dist_below = np.maximum(0.0, -rel_y)
    r2 = rel_x * rel_x + rel_z * rel_z
    # Peak downwash near drone ~ 7.5 m/s, spreading radially and decaying with height
    sigma = 0.85 + 0.28 * dist_below
    decay = np.exp(-0.22 * dist_below / max(1.0, 0.5 + 0.15 * drone_height_m))
    v_down = -7.5 * decay * np.exp(-r2 / (2.0 * sigma * sigma))
    return np.where(rel_y <= 0.1, v_down, 0.0)


def nozzle_direction_unit(spray_angle_deg: float, spray_yaw_deg: float) -> Tuple[float, float, float]:
    """
    Compute 3D unit spray axis vector from nozzle tip.
    spray_angle_deg = 0 points straight down (0, -1, 0).
    spray_angle_deg > 0 tilts toward upwind direction spray_yaw_deg.
    """
    pitch_rad = math.radians(spray_angle_deg)
    ux, uz = upwind_unit_xz(spray_yaw_deg)
    sin_p = math.sin(pitch_rad)
    cos_p = math.cos(pitch_rad)
    return (sin_p * ux, -cos_p, sin_p * uz)


def compute_physics_demo_targets(
    wind_speed_ms: float,
    wind_direction_deg: float,
    drone_height_m: float,
    drone_speed_ms: float,
    humidity_pct: float,
    nozzle_type: str = "flat_fan_11002",
    crop_type: str = "paddy",
    growth_stage: str = "flowering",
) -> Tuple[float, float]:
    """
    Transparent simplified physics-based DEMO target generator for synthetic dataset creation
    and fallback prediction when trained ML weights are missing.

    DESIGN RULES:
      1. Spray angle compensates horizontal drift caused by crosswind, altitude, droplet size,
         and forward motion lag, clamped cleanly to the nozzle's mechanical gimbal limit.
      2. Spray pressure stays strictly inside the nozzle's calibrated [min, max] bar band,
         trading finer droplets for coverage in calm air and coarser (lower-pressure) droplets
         in higher wind to curb drift.
      3. HUMIDITY DOES NOT DIRECTLY ALTER PRESSURE (honoring project requirement: no unvalidated
         pressure-vs-humidity heuristic without empirical training relationships). Humidity acts
         explicitly in the D^2-law evaporation simulation.
    """
    nozzle = get_nozzle(nozzle_type)
    _ = humidity_pct  # Explicitly unused in pressure/angle heuristic until empirically validated

    # Effective flight-time estimate using vertical nozzle jet + gravity + downwash
    base_p = nozzle.pressure_nominal_bar
    # Keep pressure closer to nominal under wind so exit velocity remains high.
    # The low-drift nozzle is selected automatically for stronger wind; pressure
    # reduction is deliberately modest to avoid losing jet momentum.
    wind_ratio = float(np.clip(wind_speed_ms / max(1.0, nozzle.recommended_wind_max_ms), 0.0, 1.4))
    pressure_span_down = base_p - nozzle.pressure_min_bar
    # Small height/canopy penetration adjustment within calibrated band (conservative!)
    height_adj = 0.10 * max(0.0, drone_height_m - 3.0) / 7.0
    crop_density_adj = {"vegetative": -0.08, "flowering": 0.05, "maturity": 0.12}.get(growth_stage, 0.0)
    target_pressure = base_p - 0.35 * pressure_span_down * min(1.0, wind_ratio) + height_adj + crop_density_adj
    target_pressure = float(np.clip(target_pressure, nozzle.pressure_min_bar, nozzle.pressure_max_bar))

    # Droplet VMD affects Stokes relaxation time / drift susceptibility.
    # Evaporation under low humidity shrinks droplets in flight (D^2 law), increasing drift coupling
    # so the nozzle tilts farther upwind to stay on target (without changing pressure directly).
    vmd_m = estimate_vmd_um(nozzle, target_pressure) * 1.0e-6
    v_exit = nozzle_exit_velocity_ms(target_pressure)
    # Approximate settling/exit vertical speed (simplified average through canopy distance)
    v_vert_eff = 0.52 * v_exit + 3.2
    fall_time = drone_height_m / max(2.0, v_vert_eff)
    k_evap = evaporation_constant_m2_s(humidity_pct)
    d_eff_m = math.sqrt(max((30.0e-6) ** 2, vmd_m * vmd_m - 0.55 * k_evap * fall_time))

    # Approximate horizontal wind drift per meter & droplet susceptibility (smaller droplets drift faster)
    tau_relax = (DROPLET_DENSITY * d_eff_m * d_eff_m) / (18.0 * AIR_VISCOSITY)  # Stokes time scale (s)
    drift_coupling = float(np.clip(fall_time / (fall_time + 1.55 * tau_relax + 0.04), 0.28, 0.985))
    # Slight forward-speed compensation bias for canopy target offset
    effective_wind = wind_speed_ms * drift_coupling + 0.06 * max(0.0, drone_speed_ms - 2.0)

    # Solve tilt angle theta such that horizontal launch component offsets drift
    # Smoothly scales up to 82 deg under extreme wind if adaptive compensation is active
    tan_angle = (effective_wind * (0.58 + 0.14 * math.sqrt(max(0.5, drone_height_m)))) / max(2.2, 0.36 * v_exit)
    raw_angle_deg = math.degrees(math.atan(max(0.0, tan_angle)))

    # Crop-stage canopy nuance (modest bounded adjustment)
    crop_factor = {"paddy": 1.00, "wheat": 0.96, "cotton": 1.06, "redgram": 1.04}.get(crop_type, 1.0)
    target_angle = float(np.clip(raw_angle_deg * crop_factor, 0.0, nozzle.max_gimbal_angle_deg))

    return round(target_angle, 2), round(target_pressure, 2)
