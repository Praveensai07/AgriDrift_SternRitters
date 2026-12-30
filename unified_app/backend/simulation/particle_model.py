"""
AgriDrift AI - Vectorized Lagrangian Droplet Trajectory Solver (Simplified Physics).

Implements the SRS FR-023..FR-027 equations:
    dx/dt = v
    dv/dt = g + (3 * rho_a * C_D) / (4 * rho_d * d) * |u_air - v| * (u_air - v)
    Re    = rho_a * d * |u_air - v| / mu_a
    D(t)^2 = max(0, D_0^2 - K(RH, T) * t)   (optional D^2-law evaporation)

Tracks exact termination status for mass balance verification (SRS AC-013):
    LANDED (on canopy/ground), EVAPORATED, OUT_OF_DOMAIN, MAX_TIME
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Dict, Tuple
import numpy as np

from simulation.spray_physics import (
    GRAVITY,
    AIR_DENSITY,
    AIR_VISCOSITY,
    DROPLET_DENSITY,
    DEFAULT_TEMP_C,
    get_nozzle,
    wind_vector_xz,
    nozzle_direction_unit,
    nozzle_exit_velocity_ms,
    estimate_vmd_um,
    effective_cone_angle_deg,
    drag_coefficient_schiller_naumann,
    evaporation_constant_m2_s,
    downwash_velocity_y,
)

STATUS_ACTIVE = 0
STATUS_LANDED = 1
STATUS_EVAPORATED = 2
STATUS_OUT_OF_DOMAIN = 3
STATUS_MAX_TIME = 4


@dataclass
class DropletSimulationResult:
    landed_x: np.ndarray
    landed_z: np.ndarray
    landed_mass_rel: np.ndarray
    landed_diameter_um: np.ndarray
    total_released_mass: float
    landed_mass_total: float
    evaporated_mass: float
    escaped_mass: float
    max_time_mass: float
    counts: Dict[str, int]
    mass_balance_error_pct: float
    mean_flight_time_s: float


def sample_polydisperse_diameters_m(
    n_particles: int,
    vmd_um: float,
    dv01_ratio: float,
    dv09_ratio: float,
    rng: np.random.Generator,
) -> np.ndarray:
    """
    Sample illustrative log-normal droplet diameters matching nozzle Dv0.1/Dv0.5/Dv0.9 ratios.
    """
    # Estimate log-normal sigma from (Dv0.9 / Dv0.5) using z_0.9 = 1.2816
    sigma_hi = math.log(max(1.05, dv09_ratio)) / 1.2816
    sigma_lo = math.log(max(1.05, 1.0 / max(0.2, dv01_ratio))) / 1.2816
    sigma = 0.5 * (sigma_hi + sigma_lo)
    mu = math.log(vmd_um * 1.0e-6)
    diameters = rng.lognormal(mean=mu, sigma=sigma, size=n_particles)
    return np.clip(diameters, 35.0e-6, 950.0e-6)


def simulate_mission_droplets(
    wind_speed_ms: float,
    wind_direction_deg: float,
    drone_height_m: float,
    drone_speed_ms: float,
    humidity_pct: float,
    spray_angle_deg: float,
    spray_yaw_deg: float,
    spray_pressure_bar: float,
    nozzle_type: str = "flat_fan_11002",
    field_size_m: float = 20.0,
    domain_size_m: float = 36.0,
    swath_spacing_m: float = 4.0,
    n_particles: int = 4000,
    dt: float = 0.02,
    max_flight_time_s: float = 8.0,
    enable_evaporation: bool = True,
    temp_c: float = DEFAULT_TEMP_C,
    seed: int = 42,
) -> DropletSimulationResult:
    """
    Simulate droplets released along a multi-pass agricultural drone lawnmower mission
    over a square target field [-field_size/2, +field_size/2]^2 centered at (0, 0).

    Note: Drone moves along Z passes (north-south) spaced across X by swath_spacing_m.
    All particles are tracked concurrently in vectorized NumPy arrays.
    """
    rng = np.random.default_rng(seed)
    nozzle = get_nozzle(nozzle_type)
    half_field = field_size_m / 2.0
    half_domain = domain_size_m / 2.0

    # Build deterministic lawnmower flight path passes across the field
    n_passes = max(2, int(round(field_size_m / swath_spacing_m)))
    pass_xs = np.linspace(-half_field + swath_spacing_m * 0.5, half_field - swath_spacing_m * 0.5, n_passes)

    # Distribute release origins uniformly along passes
    pass_idx = rng.integers(0, n_passes, size=n_particles)
    origin_x = pass_xs[pass_idx]
    origin_z = rng.uniform(-half_field + 0.5, half_field - 0.5, size=n_particles)
    origin_y = np.full(n_particles, float(drone_height_m), dtype=np.float64)

    # Drone travel direction alternates per pass (+Z even, -Z odd)
    drone_dir_z = np.where(pass_idx % 2 == 0, 1.0, -1.0)
    drone_vz = drone_dir_z * float(drone_speed_ms)

    # Nozzle spray cone & exit velocity
    vmd_um = estimate_vmd_um(nozzle, spray_pressure_bar)
    v_exit = nozzle_exit_velocity_ms(spray_pressure_bar)
    cone_half_rad = math.radians(effective_cone_angle_deg(nozzle, spray_pressure_bar) * 0.5)

    # Construct orthonormal basis around tilted nozzle axis
    ax, ay, az = nozzle_direction_unit(spray_angle_deg, spray_yaw_deg)
    axis = np.array([ax, ay, az], dtype=np.float64)
    axis /= np.linalg.norm(axis)

    ref = np.array([1.0, 0.0, 0.0]) if abs(axis[0]) < 0.8 else np.array([0.0, 0.0, 1.0])
    basis_u = np.cross(axis, ref)
    basis_u /= np.linalg.norm(basis_u)
    basis_v = np.cross(axis, basis_u)

    # Sample cone directions around nozzle axis (slightly flatter spread along cross-axis for fan nozzles)
    azim = rng.uniform(0.0, 2.0 * math.pi, size=n_particles)
    radial = np.sqrt(rng.uniform(0.0, 1.0, size=n_particles)) * math.tan(cone_half_rad)
    # Fan shaping factor: flat/drift-reduction nozzles emit wider sheet than deep cone
    fan_aspect = 0.42 if "flat" in nozzle_type or "drift" in nozzle_type else 1.0
    du = radial * np.cos(azim)
    dv = radial * np.sin(azim) * fan_aspect

    dir_x = axis[0] + du * basis_u[0] + dv * basis_v[0]
    dir_y = axis[1] + du * basis_u[1] + dv * basis_v[1]
    dir_z = axis[2] + du * basis_u[2] + dv * basis_v[2]
    dir_norm = np.sqrt(dir_x * dir_x + dir_y * dir_y + dir_z * dir_z)
    dir_x /= dir_norm
    dir_y /= dir_norm
    dir_z /= dir_norm

    # Initial droplet position (small offset below drone body at nozzle tip)
    px = origin_x + 0.06 * dir_x
    py = np.maximum(0.15, origin_y - 0.25 + 0.06 * dir_y)
    pz = origin_z + 0.06 * dir_z

    # Initial droplet velocity = nozzle jet + inherited drone motion
    exit_jitter = rng.normal(1.0, 0.08, size=n_particles)
    exit_speed = np.clip(v_exit * exit_jitter, 2.0, 35.0)
    vx = exit_speed * dir_x
    vy = exit_speed * dir_y
    vz = exit_speed * dir_z + drone_vz

    # Polydisperse droplet diameters and initial masses
    d0 = sample_polydisperse_diameters_m(n_particles, vmd_um, nozzle.dv01_ratio, nozzle.dv09_ratio, rng)
    d = d0.copy()
    m0 = DROPLET_DENSITY * (math.pi / 6.0) * np.power(d0, 3)
    m = m0.copy()
    total_released_mass = float(np.sum(m0))

    # Ambient wind vector (uniform field approximation + tiny seeded turbulence)
    wx_mean, wz_mean = wind_vector_xz(wind_speed_ms, wind_direction_deg)
    k_evap = evaporation_constant_m2_s(humidity_pct, temp_c) if enable_evaporation else 0.0
    min_diam_m = 15.0e-6

    status = np.full(n_particles, STATUS_ACTIVE, dtype=np.int8)
    flight_time = np.zeros(n_particles, dtype=np.float64)
    evaporated_mass = 0.0

    # Time integration (semi-implicit Euler with sub-stepping safety)
    n_steps = int(math.ceil(max_flight_time_s / dt))
    for _ in range(n_steps):
        active_idx = np.nonzero(status == STATUS_ACTIVE)[0]
        if active_idx.size == 0:
            break

        # Local air velocity = ambient wind + rotor downwash beneath drone
        rel_x = px[active_idx] - origin_x[active_idx]
        rel_y = py[active_idx] - origin_y[active_idx]
        rel_z = pz[active_idx] - origin_z[active_idx]

        # Subtle gust noise scaled by wind speed
        gust_amp = 0.08 * wind_speed_ms
        ux = wx_mean + (rng.normal(0.0, gust_amp, size=active_idx.size) if gust_amp > 0 else 0.0)
        uz = wz_mean + (rng.normal(0.0, gust_amp, size=active_idx.size) if gust_amp > 0 else 0.0)
        uy = downwash_velocity_y(rel_x, rel_y, rel_z, drone_height_m)

        dvx = ux - vx[active_idx]
        dvy = uy - vy[active_idx]
        dvz = uz - vz[active_idx]
        rel_speed = np.sqrt(dvx * dvx + dvy * dvy + dvz * dvz)

        d_act = d[active_idx]
        re = (AIR_DENSITY * d_act * rel_speed) / AIR_VISCOSITY
        cd = drag_coefficient_schiller_naumann(re)

        # Acceleration coefficient: (3 * rho_a * C_D) / (4 * rho_d * d) * |u - v|
        drag_coeff = (3.0 * AIR_DENSITY * cd) / (4.0 * DROPLET_DENSITY * np.maximum(d_act, 1e-6)) * rel_speed
        # Clamp explicit drag coefficient for numerical stability on tiny droplets
        drag_factor = np.minimum(drag_coeff, 0.85 / dt)

        vx[active_idx] += (drag_factor * dvx) * dt
        vy[active_idx] += (-GRAVITY + drag_factor * dvy) * dt
        vz[active_idx] += (drag_factor * dvz) * dt

        prev_y = py[active_idx].copy()
        px[active_idx] += vx[active_idx] * dt
        py[active_idx] += vy[active_idx] * dt
        pz[active_idx] += vz[active_idx] * dt
        flight_time[active_idx] += dt

        # D^2-law evaporation
        if k_evap > 0.0:
            d2_new = np.maximum(0.0, d_act * d_act - k_evap * dt)
            d_new = np.sqrt(d2_new)
            m_old = m[active_idx]
            m_new = DROPLET_DENSITY * (math.pi / 6.0) * np.power(d_new, 3)
            evaporated_mass += float(np.sum(np.maximum(0.0, m_old - m_new)))
            d[active_idx] = d_new
            m[active_idx] = m_new

            evap_done = d_new <= min_diam_m
            if np.any(evap_done):
                evap_ids = active_idx[evap_done]
                # Remaining sub-cutoff vaporizes immediately
                evaporated_mass += float(np.sum(m[evap_ids]))
                m[evap_ids] = 0.0
                status[evap_ids] = STATUS_EVAPORATED

        # Ground/canopy plane hit check (linear interpolation to y = 0)
        still_active = status[active_idx] == STATUS_ACTIVE
        hit = still_active & (py[active_idx] <= 0.0)
        if np.any(hit):
            hit_ids = active_idx[hit]
            prev_hit_y = prev_y[hit]
            denom = np.maximum(1e-6, prev_hit_y - py[hit_ids])
            frac = np.clip(prev_hit_y / denom, 0.0, 1.0)
            px[hit_ids] -= (1.0 - frac) * vx[hit_ids] * dt
            pz[hit_ids] -= (1.0 - frac) * vz[hit_ids] * dt
            py[hit_ids] = 0.0
            status[hit_ids] = STATUS_LANDED

        # Domain escape check
        escaped = (status[active_idx] == STATUS_ACTIVE) & (
            (np.abs(px[active_idx]) > half_domain) | (np.abs(pz[active_idx]) > half_domain)
        )
        if np.any(escaped):
            status[active_idx[escaped]] = STATUS_OUT_OF_DOMAIN

    # Any still active reached max time
    active_rem = status == STATUS_ACTIVE
    status[active_rem] = STATUS_MAX_TIME

    landed_mask = status == STATUS_LANDED
    escaped_mask = status == STATUS_OUT_OF_DOMAIN
    max_time_mask = status == STATUS_MAX_TIME
    evap_mask = status == STATUS_EVAPORATED

    landed_mass_total = float(np.sum(m[landed_mask]))
    escaped_mass = float(np.sum(m[escaped_mask]))
    max_time_mass = float(np.sum(m[max_time_mask]))

    accounted = landed_mass_total + evaporated_mass + escaped_mass + max_time_mass
    err_pct = abs(accounted - total_released_mass) / max(1e-18, total_released_mass) * 100.0

    mean_ft = float(np.mean(flight_time[landed_mask])) if np.any(landed_mask) else 0.0

    return DropletSimulationResult(
        landed_x=px[landed_mask],
        landed_z=pz[landed_mask],
        landed_mass_rel=m[landed_mask] / max(1e-18, total_released_mass),
        landed_diameter_um=d[landed_mask] * 1.0e6,
        total_released_mass=total_released_mass,
        landed_mass_total=landed_mass_total,
        evaporated_mass=evaporated_mass,
        escaped_mass=escaped_mass,
        max_time_mass=max_time_mass,
        counts={
            "total": int(n_particles),
            "landed": int(np.sum(landed_mask)),
            "evaporated": int(np.sum(evap_mask)),
            "escaped": int(np.sum(escaped_mask)),
            "max_time": int(np.sum(max_time_mask)),
        },
        mass_balance_error_pct=round(err_pct, 6),
        mean_flight_time_s=round(mean_ft, 3),
    )
