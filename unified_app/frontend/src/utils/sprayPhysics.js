/**
 * AgriDrift AI — Frontend Mirror of Simplified Spray Physics & Nozzle Calibration
 *
 * Matches backend/simulation/spray_physics.py coordinate and unit conventions:
 *   +X = East, -Z = North, +Z = South, +Y = Up
 *   wind_direction_deg = meteorological bearing FROM which wind blows (CW from North).
 *
 * IMPORTANT: Illustrative simulation approximations ONLY — not a certified pesticide controller.
 */

export const GRAVITY = 9.81;
export const AIR_DENSITY = 1.184;
export const AIR_VISCOSITY = 1.849e-5;
export const DROPLET_DENSITY = 997.0;
export const DEFAULT_TEMP_C = 28.0;

export const FIELD_SIZE_M = 20.0;
export const DOMAIN_SIZE_M = 36.0;
export const SWATH_SPACING_M = 4.0;
export const HEATMAP_RES = 24;

export const NOZZLE_CATALOG = {
  flat_fan_11002: {
    id: 'flat_fan_11002',
    name: 'Flat Fan 11002 (Standard)',
    category: 'Standard Flat Fan',
    pressure_min_bar: 1.5,
    pressure_max_bar: 4.0,
    pressure_nominal_bar: 3.0,
    flow_ref_lpm: 0.80,
    spray_cone_angle_deg: 55.0,
    vmd_ref_um: 210.0,
    dv01_ratio: 0.52,
    dv09_ratio: 1.65,
    pressure_width_sensitivity: 2.5,
    max_gimbal_angle_deg: 45.0,
    recommended_wind_max_ms: 5.0,
    fan_aspect: 0.42,
    notes: 'General-purpose medium-to-fine nozzle (illustrative).',
  },
  air_induction_11003: {
    id: 'air_induction_11003',
    name: 'Air Induction 11003 (Low-Drift)',
    category: 'Air Induction',
    pressure_min_bar: 2.0,
    pressure_max_bar: 5.0,
    pressure_nominal_bar: 3.5,
    flow_ref_lpm: 1.20,
    spray_cone_angle_deg: 50.0,
    vmd_ref_um: 390.0,
    dv01_ratio: 0.60,
    dv09_ratio: 1.55,
    pressure_width_sensitivity: 0.8,
    max_gimbal_angle_deg: 45.0,
    recommended_wind_max_ms: 7.5,
    fan_aspect: 0.95,
    notes: 'Coarser air-filled droplets resist drift (illustrative).',
  },
  drift_reduction_dg: {
    id: 'drift_reduction_dg',
    name: 'Drift Reduction DG-11002',
    category: 'Drift Reduction',
    pressure_min_bar: 1.5,
    pressure_max_bar: 4.0,
    pressure_nominal_bar: 2.8,
    flow_ref_lpm: 0.78,
    spray_cone_angle_deg: 48.0,
    vmd_ref_um: 310.0,
    dv01_ratio: 0.58,
    dv09_ratio: 1.58,
    pressure_width_sensitivity: 1.0,
    max_gimbal_angle_deg: 45.0,
    recommended_wind_max_ms: 6.5,
    fan_aspect: 0.46,
    notes: 'Pre-orifice drift-reduction nozzle (illustrative).',
  },
  hollow_cone_txr: {
    id: 'hollow_cone_txr',
    name: 'Hollow Cone TXR-8002',
    category: 'Hollow Cone',
    pressure_min_bar: 2.0,
    pressure_max_bar: 6.0,
    pressure_nominal_bar: 4.0,
    flow_ref_lpm: 0.92,
    spray_cone_angle_deg: 44.0,
    vmd_ref_um: 165.0,
    dv01_ratio: 0.48,
    dv09_ratio: 1.72,
    pressure_width_sensitivity: -0.6,
    max_gimbal_angle_deg: 40.0,
    recommended_wind_max_ms: 4.0,
    fan_aspect: 1.0,
    notes: 'Finer hollow-cone mist; higher wind-drift risk (illustrative).',
  },
};

export const CROP_CATALOG = {
  paddy: {
    id: 'paddy',
    name: 'Paddy Rice',
    canopy_height_m: { vegetative: 0.45, flowering: 0.85, maturity: 1.05 },
    colors: { vegetative: '#4f9d3a', flowering: '#3f8a36', maturity: '#8fa83b' },
  },
  wheat: {
    id: 'wheat',
    name: 'Wheat',
    canopy_height_m: { vegetative: 0.35, flowering: 0.75, maturity: 0.90 },
    colors: { vegetative: '#559e40', flowering: '#7aa644', maturity: '#c9a646' },
  },
  cotton: {
    id: 'cotton',
    name: 'Cotton',
    canopy_height_m: { vegetative: 0.60, flowering: 1.10, maturity: 1.35 },
    colors: { vegetative: '#2f7a3e', flowering: '#286b3a', maturity: '#3d6e42' },
  },
  redgram: {
    id: 'redgram',
    name: 'Redgram (Pigeon Pea)',
    canopy_height_m: { vegetative: 0.65, flowering: 1.25, maturity: 1.50 },
    colors: { vegetative: '#3b8c3b', flowering: '#4a8532', maturity: '#6d8237' },
  },
};

export const GROWTH_STAGES = ['vegetative', 'flowering', 'maturity'];

export function getNozzleSpec(nozzleId) {
  return NOZZLE_CATALOG[nozzleId] || NOZZLE_CATALOG.flat_fan_11002;
}

export function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

/** Travel velocity vector (vx, vz) of ambient wind blowing FROM bearing windDirDeg. */
export function windVectorXZ(windSpeedMs, windDirDeg) {
  const rad = ((windDirDeg % 360) * Math.PI) / 180;
  return {
    vx: -windSpeedMs * Math.sin(rad),
    vz: windSpeedMs * Math.cos(rad),
  };
}

/** Unit vector pointing INTO the incoming wind (upwind counter-tilt direction). */
export function upwindUnitXZ(windDirDeg) {
  const rad = ((windDirDeg % 360) * Math.PI) / 180;
  return {
    ux: Math.sin(rad),
    uz: -Math.cos(rad),
  };
}

/** 3D unit vector of spray axis emitted from nozzle tip. */
export function nozzleDirectionUnit(sprayAngleDeg, sprayYawDeg) {
  const pitchRad = (sprayAngleDeg * Math.PI) / 180;
  const { ux, uz } = upwindUnitXZ(sprayYawDeg);
  const sinP = Math.sin(pitchRad);
  const cosP = Math.cos(pitchRad);
  return {
    x: sinP * ux,
    y: -cosP,
    z: sinP * uz,
  };
}

export function nozzleFlowRateLpm(nozzle, pressureBar) {
  const p = Math.max(0.1, pressureBar);
  return nozzle.flow_ref_lpm * Math.sqrt(p / nozzle.pressure_nominal_bar);
}

export function nozzleExitVelocityMs(pressureBar, cd = 0.72) {
  const dp = Math.max(1000.0, pressureBar * 1e5);
  return cd * Math.sqrt((2.0 * dp) / DROPLET_DENSITY);
}

export function estimateVmdUm(nozzle, pressureBar) {
  const p = Math.max(0.5, pressureBar);
  return clamp(nozzle.vmd_ref_um * Math.pow(p / nozzle.pressure_nominal_bar, -0.28), 80, 650);
}

export function effectiveConeAngleDeg(nozzle, pressureBar) {
  const deltaP = pressureBar - nozzle.pressure_nominal_bar;
  return clamp(nozzle.spray_cone_angle_deg + nozzle.pressure_width_sensitivity * deltaP, 24, 72);
}

export function dragCoefficientSchillerNaumann(re) {
  const r = Math.max(re, 1e-6);
  if (r <= 1000.0) {
    return (24.0 / r) * (1.0 + 0.15 * Math.pow(r, 0.687));
  }
  return 0.44;
}

export function evaporationConstantM2S(rhPct, tempC = DEFAULT_TEMP_C) {
  const rh = clamp(rhPct, 5, 100);
  const esKpa = 0.6108 * Math.exp((17.27 * tempC) / (tempC + 237.3));
  const vpdKpa = esKpa * (1.0 - rh / 100.0);
  return Math.max(0.0, 2.2e-9 * vpdKpa);
}

export function downwashVelocityY(relX, relY, relZ, droneHeightM) {
  if (relY > 0.1) return 0.0;
  const distBelow = Math.max(0.0, -relY);
  const r2 = relX * relX + relZ * relZ;
  const sigma = 0.85 + 0.28 * distBelow;
  const decay = Math.exp((-0.22 * distBelow) / Math.max(1.0, 0.5 + 0.15 * droneHeightM));
  return -7.5 * decay * Math.exp(-r2 / (2.0 * sigma * sigma));
}

/** Generate deterministic lawnmower flight waypoints across the target field. */
export function buildFlightPath(droneHeightM, fieldSizeM = FIELD_SIZE_M, swathSpacingM = SWATH_SPACING_M) {
  const half = fieldSizeM / 2;
  const nPasses = Math.max(2, Math.round(fieldSizeM / swathSpacingM));
  const pts = [];
  for (let i = 0; i < nPasses; i++) {
    const x = -half + swathSpacingM * 0.5 + (i * (fieldSizeM - swathSpacingM)) / Math.max(1, nPasses - 1);
    const zStart = i % 2 === 0 ? -half + 1.0 : half - 1.0;
    const zEnd = i % 2 === 0 ? half - 1.0 : -half + 1.0;
    pts.push({ x, y: droneHeightM, z: zStart, spraying: true });
    pts.push({ x, y: droneHeightM, z: zEnd, spraying: true });
  }
  return pts;
}

/**
 * Compute wind-, humidity-, velocity-, and boundary-compensated nozzle aim vector
 * so droplets emitted from the nozzle land accurately on the target inside the field
 * at any wind speed.
 *
 * Returns { x, y, z, angleDeg, yawDeg, targetX, targetZ }.
 */
export function computeCompensatedNozzleAim({
  droneX = 0,
  droneY = 3.0,
  droneZ = 0,
  targetX = null,
  targetZ = null,
  droneVx = 0,
  droneVz = 0,
  windSpeed = 0,
  windDirection = 0,
  humidity = 55,
  nozzleType = 'flat_fan_11002',
  pressureBar = 3.0,
  canopyHeight = 0.85,
  fieldSizeM = FIELD_SIZE_M,
  maxTiltDeg = 82.0,
  fieldMarginM = 0.35,
}) {
  const nozzle = getNozzleSpec(nozzleType);
  const halfField = fieldSizeM * 0.5;
  const safeHalf = Math.max(1.0, halfField - fieldMarginM);
  const resolvedTargetX = clamp(targetX ?? droneX, -safeHalf, safeHalf);
  const resolvedTargetZ = clamp(targetZ ?? droneZ, -safeHalf, safeHalf);

  const landingY = Math.min(canopyHeight * 0.45, Math.max(0.06, droneY - 0.5));
  const dropH = Math.max(0.4, droneY - 0.34 - landingY);

  const { vx: wx, vz: wz } = windVectorXZ(windSpeed, windDirection);
  const vExit = nozzleExitVelocityMs(pressureBar);
  const vmdUm = estimateVmdUm(nozzle, pressureBar);
  const kEvap = evaporationConstantM2S(humidity);

  // Effective vertical speed & flight time estimate (jet + gravity + rotor downwash)
  const vVertEff = 0.42 * vExit + 2.4 + 0.25 * GRAVITY * Math.sqrt(dropH / 4.0);
  const estFlightTime = dropH / Math.max(2.0, vVertEff);

  // Account for D²-law droplet evaporation shrinking diameter in dry air
  const d0 = vmdUm * 1e-6;
  const evapShrink = kEvap * Math.max(estFlightTime, 0.85) * 6.5;
  const dMid = Math.sqrt(Math.max(30e-6 * 30e-6, d0 * d0 - evapShrink));
  const tauRelax = (DROPLET_DENSITY * dMid * dMid) / (18.0 * AIR_VISCOSITY);

  // Smaller droplets (dry air / low RH / fine nozzles) couple more tightly to ambient wind
  const driftCoupling = clamp(estFlightTime / (estFlightTime + 0.65 * tauRelax + 0.03), 0.32, 0.985);
  const humidityDriftFactor = 1.0 + 0.32 * clamp((85 - humidity) / 65, 0, 1);
  const windScale = (1.15 + 0.38 * Math.sqrt(Math.max(0.5, dropH) / 3.0)) * humidityDriftFactor;

  // Required horizontal launch displacement to counteract:
  //   1) wind drift (amplified by low-humidity evaporation)
  //   2) drone travel velocity inherited by droplets
  //   3) offset from field boundary when drone is near the edge
  const compX = (resolvedTargetX - droneX) - wx * driftCoupling * windScale * estFlightTime - droneVx * 0.18 * estFlightTime;
  const compZ = (resolvedTargetZ - droneZ) - wz * driftCoupling * windScale * estFlightTime - droneVz * 0.18 * estFlightTime;

  // Convert horizontal compensation displacement into launch pitch/yaw (unclamped up to maxTiltDeg)
  const horizMag = Math.hypot(compX, compZ);
  const horizVelReq = horizMag / Math.max(0.18, estFlightTime);
  const vertVelRef = Math.max(2.0, 0.24 * vExit + 0.6);
  const rawPitchRad = Math.atan2(horizVelReq, vertVelRef);
  const angleDeg = clamp((rawPitchRad * 180) / Math.PI, 0, maxTiltDeg);

  let yawDeg = windDirection % 360;
  if (horizMag > 1e-3) {
    // Convert horizontal aim unit vector (hx, hz) back to meteorological FROM bearing:
    // upwindUnitXZ(yaw) = (sin(yaw), -cos(yaw))
    yawDeg = (Math.atan2(compX, -compZ) * 180) / Math.PI;
    if (yawDeg < 0) yawDeg += 360;
  }

  const dir = nozzleDirectionUnit(angleDeg, yawDeg);
  return {
    x: dir.x,
    y: dir.y,
    z: dir.z,
    angleDeg: Math.round(angleDeg * 100) / 100,
    yawDeg: Math.round(yawDeg * 10) / 10,
    targetX: resolvedTargetX,
    targetZ: resolvedTargetZ,
  };
}

/**
 * Normalize either Model 2 (spray_plan.json, 10x10) or Model 1 (results.json, 5x5 density_grid)
 * into a unified grid structure for real-time 3D cell-aware spray control.
 *
 * Weed cells   -> sprayMode: 'low_spray'
 * Normal cells -> sprayMode: 'normal_spray' (mapped from Model 2 MEDIUM_SPRAY)
 * Dense cells  -> sprayMode: 'high_spray'
 */
export function buildActiveFieldGrid({ sprayPlan = null, weedResult = null } = {}) {
  if (sprayPlan?.cells && Array.isArray(sprayPlan.cells) && sprayPlan.cells.length > 0) {
    const rows = Number(sprayPlan.grid_rows) || 10;
    const cols = Number(sprayPlan.grid_cols) || 10;
    const cellsMap = new Map();
    for (const c of sprayPlan.cells) {
      const weedFrac = clamp(Number(c.weed_fraction ?? 0), 0, 1);
      const cropFrac = clamp(Number(c.crop_fraction ?? (1 - weedFrac)), 0, 1);
      const rawLabel = String(c.final_label || '').toUpperCase();

      let type = 'Normal';
      let sprayMode = 'normal_spray';
      if (rawLabel === 'NO_SPRAY' || rawLabel === 'LOW_SPRAY' || weedFrac >= 0.35) {
        type = 'Weed';
        sprayMode = 'low_spray';
      } else if (rawLabel === 'HIGH_SPRAY' && cropFrac >= 0.85) {
        type = 'Dense';
        sprayMode = 'high_spray';
      }

      cellsMap.set(`${c.row}_${c.col}`, {
        row: Number(c.row),
        col: Number(c.col),
        type,
        sprayMode,
        weedFraction: weedFrac,
        cropFraction: cropFrac,
        label: sprayMode,
        sourceLabelRaw: rawLabel || sprayMode,
      });
    }
    return {
      source: 'model_2',
      sourceLabel: 'Model 2 (spray_plan.json)',
      rows,
      cols,
      cellsMap,
    };
  }

  const m1Cells = weedResult?.density_grid?.cells;
  if (Array.isArray(m1Cells) && m1Cells.length > 0) {
    const rows = Number(weedResult.density_grid.rows) || 5;
    const cols = Number(weedResult.density_grid.columns) || 5;
    const cellsMap = new Map();
    for (const c of m1Cells) {
      const r = Number(c.row ?? 0);
      const col = Number(c.column ?? c.col ?? 0);
      const weedPct = clamp(Number(c.weedy_rice_pixel_percentage ?? 0), 0, 100);
      const vegPct = clamp(Number(c.rgb_vegetation_proxy_percentage ?? 0), 0, 100);

      let type = 'Normal';
      let sprayMode = 'normal_spray';
      if (weedPct >= 35) {
        type = 'Weed';
        sprayMode = 'low_spray';
      } else if (weedPct < 15 && vegPct >= 85) {
        type = 'Dense';
        sprayMode = 'high_spray';
      }

      cellsMap.set(`${r}_${col}`, {
        row: r,
        col,
        type,
        sprayMode,
        weedFraction: weedPct / 100,
        cropFraction: vegPct / 100,
        label: sprayMode,
        sourceLabelRaw: `M1_W${weedPct.toFixed(0)}`,
      });
    }
    return {
      source: 'model_1',
      sourceLabel: 'Model 1 (results.json)',
      rows,
      cols,
      cellsMap,
    };
  }

  return {
    source: 'synthetic',
    sourceLabel: 'Synthetic Baseline',
    rows: 10,
    cols: 10,
    cellsMap: new Map(),
  };
}

/** Map a drone world position (x, z) inside the target field to its active grid cell. */
export function getCellAtWorldXZ(grid, x, z, fieldSizeM = FIELD_SIZE_M) {
  if (!grid || !grid.rows || !grid.cols) return null;
  const half = fieldSizeM * 0.5;
  const col = clamp(Math.floor(((x + half) / fieldSizeM) * grid.cols), 0, grid.cols - 1);
  const row = clamp(Math.floor(((z + half) / fieldSizeM) * grid.rows), 0, grid.rows - 1);
  const found = grid.cellsMap?.get(`${row}_${col}`);
  if (found) return found;
  return {
    row,
    col,
    type: 'Normal',
    sprayMode: 'normal_spray',
    weedFraction: 0,
    cropFraction: 1,
    label: 'normal_spray',
    sourceLabelRaw: 'SYNTHETIC',
  };
}

/**
 * Return cell-aware spray targets clamped safely to the active nozzle band.
 *   - Weed   (low_spray)    -> sharp drop in pressure & base pitch, sparse misting plume
 *   - Normal (normal_spray) -> baseline nominal pressure & pitch
 *   - Dense  (high_spray)   -> boosted pressure & wider pitch for canopy penetration
 */
export function getCellSprayProfile(cell, nozzle, baselinePressure) {
  const safeBase = clamp(
    Number.isFinite(baselinePressure) ? baselinePressure : nozzle.pressure_nominal_bar,
    nozzle.pressure_min_bar,
    nozzle.pressure_max_bar
  );
  const type = cell?.type || 'Normal';

  if (type === 'Weed') {
    return {
      type: 'Weed',
      sprayMode: 'low_spray',
      targetPressure: Math.max(0.5, Number((nozzle.pressure_min_bar * 0.72).toFixed(2))),
      basePitchDeg: 4.0,
      emitMultiplier: 0.28,
      coneOpacity: 0.08,
      coneScale: 0.62,
    };
  }

  if (type === 'Dense') {
    return {
      type: 'Dense',
      sprayMode: 'high_spray',
      targetPressure: clamp(Number((safeBase * 1.24).toFixed(2)), nozzle.pressure_min_bar, nozzle.pressure_max_bar),
      basePitchDeg: 20.0,
      emitMultiplier: 1.55,
      coneOpacity: 0.24,
      coneScale: 1.24,
    };
  }

  return {
    type: 'Normal',
    sprayMode: 'normal_spray',
    targetPressure: Number(safeBase.toFixed(2)),
    basePitchDeg: 12.0,
    emitMultiplier: 1.0,
    coneOpacity: 0.14,
    coneScale: 1.0,
  };
}

/**
 * Physics-based trajectory displacement & wind-compensation calculator.
 *
 * Wind speed enters explicitly through three terms:
 *   1) Ambient wind velocity vector: (wx, wz) = (-v_wind sin θ, v_wind cos θ)
 *   2) Aerodynamic crosswind / downwash-bending factor: f_wind = 1 + 0.08 * v_wind
 *   3) Downwash-bent fall speed reduction: v_fall_eff = v_fall / (1 + 0.03 * v_wind)
 * Combined with D²-law evaporation (RH) and drone forward velocity inheritance.
 */
export function computeTrajectoryCompensation({
  droneX = 0,
  droneY = 3.0,
  droneZ = 0,
  droneVx = 0,
  droneVz = 0,
  windSpeed = 0,
  windDirection = 0,
  humidity = 55,
  nozzleType = 'flat_fan_11002',
  pressureBar = 3.0,
  canopyHeight = 0.85,
  cellBasePitchDeg = 12.0,
  maxTiltDeg = 82.0,
}) {
  const nozzle = getNozzleSpec(nozzleType);
  const wSpeed = Math.max(0, Number(windSpeed) || 0);
  const landingY = Math.min(canopyHeight * 0.45, Math.max(0.06, droneY - 0.5));
  const dropH = Math.max(0.4, droneY - 0.34 - landingY);

  const { vx: wx, vz: wz } = windVectorXZ(wSpeed, windDirection);
  const vExit = nozzleExitVelocityMs(pressureBar);
  const vmdUm = estimateVmdUm(nozzle, pressureBar);
  const kEvap = evaporationConstantM2S(humidity);

  // Approximate droplet fall speed from VMD (coarser droplets fall faster)
  const vFallNominal = clamp(1.2 + (vmdUm / 250.0) * 1.4, 1.0, 4.2);
  // Strong crosswind bends the rotor downwash column sideways, reducing vertical assist
  const vFallEff = vFallNominal / (1.0 + 0.03 * wSpeed);
  const vVertEff = 0.42 * vExit + vFallEff + 0.25 * GRAVITY * Math.sqrt(dropH / 4.0);
  const flightTimeS = dropH / Math.max(1.8, vVertEff);

  // D²-law droplet evaporation shrinking diameter in dry air
  const d0 = vmdUm * 1e-6;
  const evapShrink = kEvap * Math.max(flightTimeS, 0.85) * 6.5;
  const dMid = Math.sqrt(Math.max(30e-6 * 30e-6, d0 * d0 - evapShrink));
  const tauRelax = (DROPLET_DENSITY * dMid * dMid) / (18.0 * AIR_VISCOSITY);

  // Drift coupling + explicit wind-speed aerodynamic drag / downwash-bending factor
  const driftCoupling = clamp(flightTimeS / (flightTimeS + 0.65 * tauRelax + 0.03), 0.32, 0.985);
  const windSpeedFactor = 1.0 + 0.08 * wSpeed;
  const humidityHeightFactor = (1.0 + 0.32 * clamp((85 - humidity) / 65, 0, 1)) * (1.0 + 0.28 * Math.sqrt(Math.max(0.5, dropH) / 3.0));

  // Predicted horizontal trajectory displacement (meters) caused by wind + drone speed
  const displacementX = wx * driftCoupling * windSpeedFactor * humidityHeightFactor * flightTimeS + droneVx * 0.18 * flightTimeS;
  const displacementZ = wz * driftCoupling * windSpeedFactor * humidityHeightFactor * flightTimeS + droneVz * 0.18 * flightTimeS;
  const displacementM = Math.hypot(displacementX, displacementZ);

  // Compensating aim vector points opposite the predicted displacement (into the wind)
  const compX = -displacementX;
  const compZ = -displacementZ;
  const horizVelReq = displacementM / Math.max(0.18, flightTimeS);
  const vertVelRef = Math.max(2.0, 0.24 * vExit + 0.6);
  const windCompPitchDeg = (Math.atan2(horizVelReq, vertVelRef) * 180) / Math.PI;

  const finalPitchDeg = clamp(cellBasePitchDeg + windCompPitchDeg, 0, maxTiltDeg);

  let yawDeg = windDirection % 360;
  if (displacementM > 1e-3) {
    yawDeg = (Math.atan2(compX, -compZ) * 180) / Math.PI;
    if (yawDeg < 0) yawDeg += 360;
  }

  const dir = nozzleDirectionUnit(finalPitchDeg, yawDeg);
  return {
    x: dir.x,
    y: dir.y,
    z: dir.z,
    displacementX,
    displacementZ,
    displacementM: Math.round(displacementM * 100) / 100,
    flightTimeS: Math.round(flightTimeS * 100) / 100,
    vFallMs: Math.round(vFallEff * 100) / 100,
    windSpeedFactor: Math.round(windSpeedFactor * 100) / 100,
    cellBasePitchDeg: Math.round(cellBasePitchDeg * 10) / 10,
    windCompPitchDeg: Math.round(windCompPitchDeg * 10) / 10,
    finalPitchDeg: Math.round(finalPitchDeg * 10) / 10,
    yawDeg: Math.round(yawDeg * 10) / 10,
    targetX: droneX,
    targetZ: droneZ,
  };
}

/** Client-side fallback mirror ONLY used when FastAPI backend is unreachable. */
export function computeClientFallbackPrediction(params) {
  const nozzle = getNozzleSpec(params.nozzle_type);
  const windRatio = clamp(params.wind_speed / Math.max(1.0, nozzle.recommended_wind_max_ms), 0, 1.4);
  const pSpanDown = nozzle.pressure_nominal_bar - nozzle.pressure_min_bar;
  const heightAdj = (0.10 * Math.max(0, params.drone_height - 3.0)) / 7.0;
  const cropDensityAdj =
    params.growth_stage === 'vegetative' ? -0.08 : params.growth_stage === 'maturity' ? 0.12 : 0.05;

  const pressure = clamp(
    nozzle.pressure_nominal_bar - 0.35 * pSpanDown * Math.min(1.0, windRatio) + heightAdj + cropDensityAdj,
    nozzle.pressure_min_bar,
    nozzle.pressure_max_bar
  );

  const cropSpec = CROP_CATALOG[params.crop_type] || CROP_CATALOG.paddy;
  const canopyHeight = cropSpec.canopy_height_m[params.growth_stage] || 0.85;
  const aim = computeCompensatedNozzleAim({
    droneX: 0,
    droneY: params.drone_height,
    droneZ: 0,
    droneVx: 0,
    droneVz: params.drone_speed,
    windSpeed: params.wind_speed,
    windDirection: params.wind_direction,
    humidity: params.humidity,
    nozzleType: params.nozzle_type,
    pressureBar: pressure,
    canopyHeight,
    maxTiltDeg: 82.0,
  });

  const roundedAngle = Math.round(aim.angleDeg * 100) / 100;
  const roundedPressure = Math.round(pressure * 100) / 100;
  const safety = validateClientSafety(params, roundedAngle, roundedPressure);

  return {
    spray_angle: roundedAngle,
    spray_yaw: Math.round(aim.yawDeg * 10) / 10,
    spray_pressure: roundedPressure,
    flow_rate_lpm: Math.round(nozzleFlowRateLpm(nozzle, roundedPressure) * 1000) / 1000,
    vmd_microns: Math.round(estimateVmdUm(nozzle, roundedPressure) * 10) / 10,
    cone_angle_deg: Math.round(effectiveConeAngleDeg(nozzle, roundedPressure) * 10) / 10,
    status: safety.status,
    model_mode: 'DEMO',
    model_version: '1.0.0-client-fallback',
    prediction_engine: 'CLIENT_PHYSICS_FALLBACK',
    data_source: 'BACKEND_OFFLINE_DEMO_MIRROR',
    warnings: safety.warnings,
    units: { angle: 'degrees', yaw: 'degrees', pressure: 'bar', flow_rate: 'L/min', vmd: 'microns' },
    uncertainty: { angle_std_deg: null, pressure_std_bar: null },
    ood_flags: [],
    safety,
  };
}

/** Client-side safety validation mirroring backend/safety/validation.py. */
export function validateClientSafety(params, sprayAngle, sprayPressure) {
  const nozzle = getNozzleSpec(params.nozzle_type);
  const warnings = [];
  const stopReasons = [];
  const warnLimit = Math.min(params.safetyWindWarn ?? 5.0, nozzle.recommended_wind_max_ms);
  const cutoffLimit = Math.min(params.safetyWindCutoff ?? 8.0, nozzle.recommended_wind_max_ms);
  const maxHeight = params.safetyMaxHeight ?? 8.0;

  if (!Number.isFinite(params.wind_speed) || !Number.isFinite(sprayAngle) || !Number.isFinite(sprayPressure)) {
    stopReasons.push('Missing or non-finite sensor/control value.');
  }
  if (params.wind_speed > cutoffLimit) {
    stopReasons.push(`Wind speed ${params.wind_speed.toFixed(1)} m/s exceeds configured cutoff (${cutoffLimit.toFixed(1)} m/s). Fail-safe STOP triggered.`);
  } else if (params.wind_speed > warnLimit) {
    warnings.push(`Elevated wind speed ${params.wind_speed.toFixed(1)} m/s exceeds caution threshold (${warnLimit.toFixed(1)} m/s for ${nozzle.name}).`);
  }
  if (sprayPressure < nozzle.pressure_min_bar || sprayPressure > nozzle.pressure_max_bar) {
    stopReasons.push(`Pressure ${sprayPressure.toFixed(2)} bar outside nozzle limits [${nozzle.pressure_min_bar}, ${nozzle.pressure_max_bar}] bar.`);
  }
  if (sprayAngle < 0 || sprayAngle > nozzle.max_gimbal_angle_deg) {
    stopReasons.push(`Nozzle angle ${sprayAngle.toFixed(1)}° outside gimbal limit [0°, ${nozzle.max_gimbal_angle_deg}°].`);
  }
  if (params.drone_height > maxHeight) {
    warnings.push(`Drone height ${params.drone_height.toFixed(1)} m exceeds advisory ceiling (${maxHeight.toFixed(1)} m).`);
  }
  if (params.humidity < 35) {
    warnings.push(`Low relative humidity (${params.humidity}%): elevated droplet evaporation in simulation.`);
  }

  if (stopReasons.length > 0) {
    return { decision: 'STOP', spray_permitted: false, status: 'STOPPED', warnings: [...stopReasons, ...warnings], reasons: stopReasons };
  }
  if (warnings.length > 0) {
    return { decision: 'WARNING', spray_permitted: true, status: 'WARNING', warnings, reasons: warnings };
  }
  return { decision: 'ALLOW', spray_permitted: true, status: 'ACTIVE', warnings: [], reasons: [] };
}

/** Run a fast paired Monte-Carlo comparison locally if backend is offline. */
export function runClientComparisonFallback(params, aiAngle, aiYaw, aiPressure, nParticles = 1800) {
  const simulate = (angle, yaw, pressure, seedOffset) => {
    const nozzle = getNozzleSpec(params.nozzle_type);
    const halfField = FIELD_SIZE_M / 2;
    const halfDomain = DOMAIN_SIZE_M / 2;
    const grid = new Float32Array(HEATMAP_RES * HEATMAP_RES);
    const profileX = new Float32Array(HEATMAP_RES);
    let seed = 1337 + seedOffset;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const gauss = () => {
      const u1 = Math.max(1e-6, rand());
      const u2 = rand();
      return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    };

    const nPasses = Math.max(2, Math.round(FIELD_SIZE_M / SWATH_SPACING_M));
    const vmdUm = estimateVmdUm(nozzle, pressure);
    const vExit = nozzleExitVelocityMs(pressure);
    const coneHalfRad = ((effectiveConeAngleDeg(nozzle, pressure) * 0.5) * Math.PI) / 180;
    const axis = nozzleDirectionUnit(angle, yaw);
    const ref = Math.abs(axis.x) < 0.8 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 0, z: 1 };
    let bux = axis.y * ref.z - axis.z * ref.y;
    let buy = axis.z * ref.x - axis.x * ref.z;
    let buz = axis.x * ref.y - axis.y * ref.x;
    const bLen = Math.hypot(bux, buy, buz) || 1;
    bux /= bLen; buy /= bLen; buz /= bLen;
    const bvx = axis.y * buz - axis.z * buy;
    const bvy = axis.z * bux - axis.x * buz;
    const bvz = axis.x * buy - axis.y * bux;

    const { vx: wx, vz: wz } = windVectorXZ(params.wind_speed, params.wind_direction);
    const kEvap = evaporationConstantM2S(params.humidity);
    const dt = 0.03;

    let totalMass = 0;
    let targetMass = 0;
    let offTargetMass = 0;
    let evapMass = 0;
    let escapedMass = 0;

    for (let i = 0; i < nParticles; i++) {
      const pi = Math.floor(rand() * nPasses);
      const ox = -halfField + SWATH_SPACING_M * 0.5 + (pi * (FIELD_SIZE_M - SWATH_SPACING_M)) / Math.max(1, nPasses - 1);
      const oz = -halfField + 0.5 + rand() * (FIELD_SIZE_M - 1.0);
      const oy = params.drone_height;
      const droneVz = (pi % 2 === 0 ? 1 : -1) * params.drone_speed;

      const azim = rand() * Math.PI * 2;
      const radial = Math.sqrt(rand()) * Math.tan(coneHalfRad);
      const du = radial * Math.cos(azim);
      const dv = radial * Math.sin(azim) * nozzle.fan_aspect;

      let dx = axis.x + du * bux + dv * bvx;
      let dy = axis.y + du * buy + dv * bvy;
      let dz = axis.z + du * buz + dv * bvz;
      const dl = Math.hypot(dx, dy, dz) || 1;
      dx /= dl; dy /= dl; dz /= dl;

      const exitSpd = clamp(vExit * (1 + 0.08 * gauss()), 2, 35);
      let px = ox + 0.06 * dx;
      let py = Math.max(0.15, oy - 0.25 + 0.06 * dy);
      let pz = oz + 0.06 * dz;
      let vx = exitSpd * dx;
      let vy = exitSpd * dy;
      let vz = exitSpd * dz + droneVz;

      const sigma = Math.log(Math.max(1.05, nozzle.dv09_ratio)) / 1.2816;
      let d = clamp(vmdUm * 1e-6 * Math.exp(sigma * gauss()), 35e-6, 950e-6);
      let m = DROPLET_DENSITY * (Math.PI / 6) * d * d * d;
      totalMass += m;

      let state = 0;
      for (let s = 0; s < 220; s++) {
        const uy = downwashVelocityY(px - ox, py - oy, pz - oz, oy);
        const dvx = wx - vx;
        const dvy = uy - vy;
        const dvz = wz - vz;
        const rspd = Math.hypot(dvx, dvy, dvz);
        const re = (AIR_DENSITY * d * rspd) / AIR_VISCOSITY;
        const cd = dragCoefficientSchillerNaumann(re);
        const df = Math.min((3 * AIR_DENSITY * cd) / (4 * DROPLET_DENSITY * Math.max(d, 1e-6)) * rspd, 0.85 / dt);
        vx += df * dvx * dt;
        vy += (-GRAVITY + df * dvy) * dt;
        vz += df * dvz * dt;
        const prevY = py;
        px += vx * dt;
        py += vy * dt;
        pz += vz * dt;

        const d2 = Math.max(0, d * d - kEvap * dt);
        const dNew = Math.sqrt(d2);
        const mNew = DROPLET_DENSITY * (Math.PI / 6) * dNew * dNew * dNew;
        evapMass += Math.max(0, m - mNew);
        d = dNew;
        m = mNew;
        if (d <= 15e-6) {
          evapMass += m;
          m = 0;
          state = 2;
          break;
        }
        if (py <= 0) {
          const frac = clamp(prevY / Math.max(1e-6, prevY - py), 0, 1);
          px -= (1 - frac) * vx * dt;
          pz -= (1 - frac) * vz * dt;
          state = 1;
          break;
        }
        if (Math.abs(px) > halfDomain || Math.abs(pz) > halfDomain) {
          escapedMass += m;
          state = 3;
          break;
        }
      }
      if (state === 0) escapedMass += m;
      if (state === 1) {
        if (Math.abs(px) <= halfField && Math.abs(pz) <= halfField) targetMass += m;
        else offTargetMass += m;
        const gx = clamp(Math.floor(((px + halfDomain) / DOMAIN_SIZE_M) * HEATMAP_RES), 0, HEATMAP_RES - 1);
        const gz = clamp(Math.floor(((pz + halfDomain) / DOMAIN_SIZE_M) * HEATMAP_RES), 0, HEATMAP_RES - 1);
        grid[gx * HEATMAP_RES + gz] += m;
        profileX[gx] += m;
      }
    }

    const cells = [];
    const targetVals = [];
    let maxCellPct = 0;
    const cellStep = DOMAIN_SIZE_M / HEATMAP_RES;
    for (let ix = 0; ix < HEATMAP_RES; ix++) {
      const row = [];
      const cx = -halfDomain + (ix + 0.5) * cellStep;
      for (let iz = 0; iz < HEATMAP_RES; iz++) {
        const cz = -halfDomain + (iz + 0.5) * cellStep;
        const pct = (grid[ix * HEATMAP_RES + iz] / Math.max(1e-18, totalMass)) * 100;
        if (pct > maxCellPct) maxCellPct = pct;
        row.push(Math.round(pct * 10000) / 10000);
        if (Math.abs(cx) <= halfField && Math.abs(cz) <= halfField) targetVals.push(pct);
      }
      cells.push(row);
    }

    const meanVal = targetVals.reduce((a, b) => a + b, 0) / Math.max(1, targetVals.length);
    const variance = targetVals.reduce((a, b) => a + (b - meanVal) ** 2, 0) / Math.max(1, targetVals.length);
    const cvPct = meanVal > 1e-9 ? (Math.sqrt(variance) / meanVal) * 100 : 999;
    const threshold = 0.25 * (100 / Math.max(1, targetVals.length));
    const coveragePct = (targetVals.filter((v) => v >= threshold).length / Math.max(1, targetVals.length)) * 100;

    const passLen = FIELD_SIZE_M;
    const turnLen = (nPasses - 1) * SWATH_SPACING_M * 1.4;
    const missionTime = (nPasses * passLen + turnLen) / Math.max(0.5, params.drone_speed);
    const sprayTime = (nPasses * passLen) / Math.max(0.5, params.drone_speed);
    const flow = nozzleFlowRateLpm(nozzle, pressure);
    const totalL = flow * (sprayTime / 60);
    const lHa = totalL / ((FIELD_SIZE_M * FIELD_SIZE_M) / 10000);

    return {
      settings: { spray_angle_deg: angle, spray_yaw_deg: yaw, spray_pressure_bar: pressure },
      metrics: {
        target_deposition_pct: Math.round((targetMass / totalMass) * 10000) / 100,
        off_target_drift_pct: Math.round(((offTargetMass + escapedMass) / totalMass) * 10000) / 100,
        evaporated_pct: Math.round((evapMass / totalMass) * 10000) / 100,
        escaped_pct: Math.round((escapedMass / totalMass) * 10000) / 100,
        uniformity_cv_pct: Math.round(cvPct * 100) / 100,
        coverage_pct: Math.round(coveragePct * 100) / 100,
        flow_rate_lpm: Math.round(flow * 1000) / 1000,
        spray_consumption_l: Math.round(totalL * 1000) / 1000,
        spray_consumption_l_ha: Math.round(lHa * 10) / 10,
        mission_time_s: Math.round(missionTime * 10) / 10,
      },
      heatmap: {
        grid_res: HEATMAP_RES,
        domain_size_m: DOMAIN_SIZE_M,
        field_size_m: FIELD_SIZE_M,
        max_cell_pct: Math.round(maxCellPct * 10000) / 10000,
        cells,
      },
      swath_profile: Array.from(profileX, (v, idx) => ({
        x_m: Math.round((-halfDomain + (idx + 0.5) * cellStep) * 100) / 100,
        deposition_pct: Math.round((v / totalMass) * 100000) / 1000,
        in_target: Math.abs(-halfDomain + (idx + 0.5) * cellStep) <= halfField,
      })),
    };
  };

  const nozzle = getNozzleSpec(params.nozzle_type);
  const conv = simulate(0, 0, nozzle.pressure_nominal_bar, 0);
  const ai = simulate(aiAngle, aiYaw, aiPressure, 0);

  return {
    provenance: 'CLIENT_PHYSICS_FALLBACK_DEMO',
    disclaimer:
      'Backend API is offline — comparison computed in-browser using simplified physics mirror with identical seeded conditions. Not field-measured data.',
    conditions: { ...params, n_particles: nParticles },
    conventional: conv,
    agridrift_ai: ai,
    deltas_ai_minus_conventional: {
      target_deposition_pct_pts: Math.round((ai.metrics.target_deposition_pct - conv.metrics.target_deposition_pct) * 100) / 100,
      off_target_drift_pct_pts: Math.round((ai.metrics.off_target_drift_pct - conv.metrics.off_target_drift_pct) * 100) / 100,
      uniformity_cv_pct_pts: Math.round((ai.metrics.uniformity_cv_pct - conv.metrics.uniformity_cv_pct) * 100) / 100,
      coverage_pct_pts: Math.round((ai.metrics.coverage_pct - conv.metrics.coverage_pct) * 100) / 100,
      consumption_l_ha_diff: Math.round((ai.metrics.spray_consumption_l_ha - conv.metrics.spray_consumption_l_ha) * 10) / 10,
      mission_time_s_diff: Math.round((ai.metrics.mission_time_s - conv.metrics.mission_time_s) * 10) / 10,
    },
  };
}
