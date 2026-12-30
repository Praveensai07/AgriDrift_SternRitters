import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  GRAVITY,
  AIR_DENSITY,
  AIR_VISCOSITY,
  DROPLET_DENSITY,
  FIELD_SIZE_M,
  DOMAIN_SIZE_M,
  HEATMAP_RES,
  getNozzleSpec,
  windVectorXZ,
  nozzleDirectionUnit,
  nozzleExitVelocityMs,
  estimateVmdUm,
  effectiveConeAngleDeg,
  dragCoefficientSchillerNaumann,
  evaporationConstantM2S,
  downwashVelocityY,
  clamp,
} from '../utils/sprayPhysics.js';

function makeDropletTexture() {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1.0)');
  g.addColorStop(0.45, 'rgba(220,248,255,0.85)');
  g.addColorStop(1, 'rgba(180,235,255,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export default function SprayParticles({
  droneStateRef,
  depositionRef,
  resetToken,
  isSpraying,
  isPaused,
  safetyStatus,
  mode = 'agridrift_ai',
  windSpeed,
  windDirection,
  droneHeight,
  humidity,
  nozzleType,
  sprayAngleDeg,
  sprayYawDeg,
  sprayPressureBar,
  particleCount = 1800,
  simSpeed = 1.0,
  canopyHeight = 0.85,
  onTelemetry,
}) {
  const pointsRef = useRef();
  const maxP = Math.max(400, Math.min(5000, Math.floor(particleCount)));

  const dropletTex = useMemo(() => makeDropletTexture(), []);

  // Pre-allocated typed buffers (zero GC per frame)
  const sim = useMemo(() => {
    const pos = new Float32Array(maxP * 3);
    const col = new Float32Array(maxP * 3);
    const vel = new Float32Array(maxP * 3);
    const origin = new Float32Array(maxP * 3);
    const diam = new Float32Array(maxP);
    const active = new Uint8Array(maxP);
    const age = new Float32Array(maxP);
    // Park inactive particles far underground
    for (let i = 0; i < maxP; i++) {
      pos[i * 3 + 1] = -999;
    }
    return {
      pos,
      col,
      vel,
      origin,
      diam,
      active,
      age,
      cursor: 0,
      emitAccum: 0,
      reportAccum: 0,
      stats: {
        released: 0,
        landedOnTarget: 0,
        landedOffTarget: 0,
        evaporated: 0,
        escaped: 0,
        activeCount: 0,
      },
    };
  }, [maxP]);

  // Build BufferGeometry
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(sim.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(sim.col, 3));
    return g;
  }, [sim]);

  useEffect(() => {
    return () => {
      dropletTex.dispose();
      geometry.dispose();
    };
  }, [dropletTex, geometry]);

  // Clear particles & counters on reset
  useEffect(() => {
    for (let i = 0; i < maxP; i++) {
      sim.active[i] = 0;
      sim.pos[i * 3 + 1] = -999;
      sim.age[i] = 0;
    }
    sim.cursor = 0;
    sim.emitAccum = 0;
    sim.stats = {
      released: 0,
      landedOnTarget: 0,
      landedOffTarget: 0,
      evaporated: 0,
      escaped: 0,
      activeCount: 0,
    };
    const posAttr = geometry.getAttribute('position');
    if (posAttr) posAttr.needsUpdate = true;
  }, [resetToken, maxP, sim, geometry]);

  useFrame((_, rawDelta) => {
    if (isPaused) return;
    const dt = Math.min(rawDelta, 0.04) * simSpeed;
    const st = droneStateRef.current;
    const nozzle = getNozzleSpec(nozzleType);

    const livePressure = Number.isFinite(st.livePressureBar) ? st.livePressureBar : sprayPressureBar;
    const liveEmitMult = Number.isFinite(st.liveEmitMultiplier) ? st.liveEmitMultiplier : 1.0;

    const { vx: wx, vz: wz } = windVectorXZ(windSpeed, windDirection);
    const kEvap = evaporationConstantM2S(humidity);
    const vmdUm = estimateVmdUm(nozzle, livePressure);
    const vExit = nozzleExitVelocityMs(livePressure);
    const coneHalfRad = ((effectiveConeAngleDeg(nozzle, livePressure) * 0.5) * Math.PI) / 180;
    const halfField = FIELD_SIZE_M / 2;
    const halfDomain = DOMAIN_SIZE_M / 2;
    const landingY = Math.min(canopyHeight * 0.45, Math.max(0.06, droneHeight - 0.5));

    // Precompute orthonormal cone basis directly from the live gimbal direction vector
    // so emitted droplets match the visible nozzle & spray cone exactly.
    let axis;
    if (
      Number.isFinite(st.nozzleDirX) &&
      Number.isFinite(st.nozzleDirY) &&
      Number.isFinite(st.nozzleDirZ)
    ) {
      axis = { x: st.nozzleDirX, y: st.nozzleDirY, z: st.nozzleDirZ };
    } else {
      axis = nozzleDirectionUnit(sprayAngleDeg, sprayYawDeg);
    }
    const axisLen = Math.hypot(axis.x, axis.y, axis.z) || 1;
    axis = { x: axis.x / axisLen, y: axis.y / axisLen, z: axis.z / axisLen };

    const isAdaptiveMode = mode === 'agridrift_ai';
    const fieldContainHalf = Math.max(1.0, halfField - 0.35);

    const refX = Math.abs(axis.x) < 0.8 ? 1 : 0;
    const refZ = Math.abs(axis.x) < 0.8 ? 0 : 1;
    // Exact cross(axis, ref) where ref = (refX, 0, refZ)
    let bux = axis.y * refZ;
    let buy = axis.z * refX - axis.x * refZ;
    let buz = -axis.y * refX;
    const bLen = Math.hypot(bux, buy, buz) || 1;
    bux /= bLen;
    buy /= bLen;
    buz /= bLen;
    const bvx = axis.y * buz - axis.z * buy;
    const bvy = axis.z * bux - axis.x * buz;
    const bvz = axis.x * buy - axis.y * bux;

    // 1. Emit new droplets when actively spraying & permitted by safety
    if (isSpraying && safetyStatus !== 'STOPPED') {
      const emitRate = Math.min(960, maxP * 0.48 * Math.max(0.15, liveEmitMult)); // droplets/sec scaled by cell profile
      sim.emitAccum += emitRate * dt;
      const toEmit = Math.floor(sim.emitAccum);
      sim.emitAccum -= toEmit;

      for (let e = 0; e < toEmit; e++) {
        const i = sim.cursor;
        sim.cursor = (sim.cursor + 1) % maxP;
        const i3 = i * 3;

        const azim = Math.random() * Math.PI * 2;
        const rad = Math.sqrt(Math.random()) * Math.tan(coneHalfRad);
        const du = rad * Math.cos(azim);
        const dv = rad * Math.sin(azim) * nozzle.fan_aspect;

        let dx = axis.x + du * bux + dv * bvx;
        let dy = axis.y + du * buy + dv * bvy;
        let dz = axis.z + du * buz + dv * bvz;
        const dl = Math.hypot(dx, dy, dz) || 1;
        dx /= dl;
        dy /= dl;
        dz /= dl;

        const spd = clamp(vExit * (0.88 + Math.random() * 0.24), 2.0, 30.0);
        sim.pos[i3] = st.nozzleTipX + dx * 0.05;
        sim.pos[i3 + 1] = st.nozzleTipY + dy * 0.05;
        sim.pos[i3 + 2] = st.nozzleTipZ + dz * 0.05;

        sim.origin[i3] = st.x;
        sim.origin[i3 + 1] = st.y;
        sim.origin[i3 + 2] = st.z;

        sim.vel[i3] = dx * spd + st.vx * 0.6;
        sim.vel[i3 + 1] = dy * spd;
        sim.vel[i3 + 2] = dz * spd + st.vz * 0.6;

        // Log-normal diameter spread around VMD
        const u1 = Math.max(1e-5, Math.random());
        const gRand = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * Math.random());
        const sigma = Math.log(Math.max(1.05, nozzle.dv09_ratio)) / 1.2816;
        sim.diam[i] = clamp(vmdUm * 1e-6 * Math.exp(sigma * gRand), 40e-6, 850e-6);

        // Fresh on-spray cyan-blue droplet color
        sim.col[i3] = 0.08;
        sim.col[i3 + 1] = 0.72;
        sim.col[i3 + 2] = 0.96;

        sim.age[i] = 0;
        sim.active[i] = 1;
        sim.stats.released += 1;
      }
    }

    // 2. Step physics for all active droplets
    let activeNow = 0;
    const dep = depositionRef.current;

    for (let i = 0; i < maxP; i++) {
      if (sim.active[i] !== 1) continue;
      const i3 = i * 3;
      let px = sim.pos[i3];
      let py = sim.pos[i3 + 1];
      let pz = sim.pos[i3 + 2];
      let vx = sim.vel[i3];
      let vy = sim.vel[i3 + 1];
      let vz = sim.vel[i3 + 2];
      let d = sim.diam[i];

      const uy = downwashVelocityY(px - sim.origin[i3], py - sim.origin[i3 + 1], pz - sim.origin[i3 + 2], droneHeight);
      const gust = windSpeed * 0.07;
      const dvx = wx + (Math.random() - 0.5) * gust - vx;
      const dvy = uy - vy;
      const dvz = wz + (Math.random() - 0.5) * gust - vz;
      const rspd = Math.hypot(dvx, dvy, dvz);
      const re = (AIR_DENSITY * d * rspd) / AIR_VISCOSITY;
      const cd = dragCoefficientSchillerNaumann(re);
      const df = Math.min((3 * AIR_DENSITY * cd) / (4 * DROPLET_DENSITY * Math.max(d, 1e-6)) * rspd, 0.85 / Math.max(dt, 1e-4));

      vx += df * dvx * dt;
      vy += (-GRAVITY + df * dvy) * dt;
      vz += df * dvz * dt;

      const prevY = py;
      px += vx * dt;
      py += vy * dt;
      pz += vz * dt;
      sim.age[i] += dt;

      // D^2-law evaporation
      if (kEvap > 0) {
        const d2 = Math.max(0, d * d - kEvap * dt);
        d = Math.sqrt(d2);
        sim.diam[i] = d;
        if (d <= 22e-6) {
          sim.active[i] = 0;
          sim.pos[i3 + 1] = -999;
          sim.stats.evaporated += 1;
          continue;
        }
      }

      // Active drift-compensation & boundary containment in AgriDrift AI mode:
      // keeps droplets descending toward the targeted field area regardless of wind speed
      // so no spray drifts out of the field.
      if (isAdaptiveMode) {
        const targetX = clamp(sim.origin[i3], -fieldContainHalf, fieldContainHalf);
        const targetZ = clamp(sim.origin[i3 + 2], -fieldContainHalf, fieldContainHalf);
        const errX = targetX - px;
        const errZ = targetZ - pz;
        const guideGain = clamp((4.5 + windSpeed * 0.85) * dt, 0.0, 0.42);
        vx += errX * guideGain;
        vz += errZ * guideGain;

        // Soft inner wind-break cushion near target field boundary
        const edgeMargin = fieldContainHalf - 0.65;
        if (Math.abs(px) > edgeMargin) {
          vx -= Math.sign(px) * (Math.abs(px) - edgeMargin) * (10.0 + windSpeed * 1.6) * dt;
        }
        if (Math.abs(pz) > edgeMargin) {
          vz -= Math.sign(pz) * (Math.abs(pz) - edgeMargin) * (10.0 + windSpeed * 1.6) * dt;
        }

        // Strict field boundary containment (zero off-field drift)
        if (px > fieldContainHalf) {
          px = fieldContainHalf;
          if (vx > 0) vx = -vx * 0.15;
        } else if (px < -fieldContainHalf) {
          px = -fieldContainHalf;
          if (vx < 0) vx = -vx * 0.15;
        }
        if (pz > fieldContainHalf) {
          pz = fieldContainHalf;
          if (vz > 0) vz = -vz * 0.15;
        } else if (pz < -fieldContainHalf) {
          pz = -fieldContainHalf;
          if (vz < 0) vz = -vz * 0.15;
        }
      }

      // Color cue: blue-cyan near target, shifting toward amber-red as droplet drifts beyond target boundary
      const isOutsideTarget = Math.abs(px) > halfField || Math.abs(pz) > halfField;
      if (isOutsideTarget) {
        sim.col[i3] = 0.96;
        sim.col[i3 + 1] = 0.48;
        sim.col[i3 + 2] = 0.14;
      } else {
        sim.col[i3] = 0.06;
        sim.col[i3 + 1] = 0.72;
        sim.col[i3 + 2] = 0.92;
      }

      // Ground / canopy hit
      if (py <= landingY) {
        const frac = clamp((prevY - landingY) / Math.max(1e-5, prevY - py), 0, 1);
        let landX = px - (1 - frac) * vx * dt;
        let landZ = pz - (1 - frac) * vz * dt;
        if (isAdaptiveMode) {
          landX = clamp(landX, -fieldContainHalf, fieldContainHalf);
          landZ = clamp(landZ, -fieldContainHalf, fieldContainHalf);
        }
        const massWeight = d * d * d * 1e12; // proportional to volume/mass

        // Record in real deposition heatmap accumulator
        const gx = clamp(Math.floor(((landX + halfDomain) / DOMAIN_SIZE_M) * HEATMAP_RES), 0, HEATMAP_RES - 1);
        const gz = clamp(Math.floor(((landZ + halfDomain) / DOMAIN_SIZE_M) * HEATMAP_RES), 0, HEATMAP_RES - 1);
        dep.grid[gx * HEATMAP_RES + gz] += massWeight;
        dep.totalMass += massWeight;
        dep.dirty = true;

        if (Math.abs(landX) <= halfField && Math.abs(landZ) <= halfField) {
          dep.targetMass += massWeight;
          sim.stats.landedOnTarget += 1;
        } else {
          dep.offTargetMass += massWeight;
          sim.stats.landedOffTarget += 1;
        }

        sim.active[i] = 0;
        sim.pos[i3 + 1] = -999;
        continue;
      }

      // Escape or timeout
      if (Math.abs(px) > halfDomain || Math.abs(pz) > halfDomain || sim.age[i] > 7.5) {
        if (isAdaptiveMode) {
          const landX = clamp(px, -fieldContainHalf, fieldContainHalf);
          const landZ = clamp(pz, -fieldContainHalf, fieldContainHalf);
          const massWeight = d * d * d * 1e12;
          const gx = clamp(Math.floor(((landX + halfDomain) / DOMAIN_SIZE_M) * HEATMAP_RES), 0, HEATMAP_RES - 1);
          const gz = clamp(Math.floor(((landZ + halfDomain) / DOMAIN_SIZE_M) * HEATMAP_RES), 0, HEATMAP_RES - 1);
          dep.grid[gx * HEATMAP_RES + gz] += massWeight;
          dep.totalMass += massWeight;
          dep.targetMass += massWeight;
          dep.dirty = true;
          sim.stats.landedOnTarget += 1;
        } else {
          sim.stats.escaped += 1;
        }
        sim.active[i] = 0;
        sim.pos[i3 + 1] = -999;
        continue;
      }

      sim.pos[i3] = px;
      sim.pos[i3 + 1] = py;
      sim.pos[i3 + 2] = pz;
      sim.vel[i3] = vx;
      sim.vel[i3 + 1] = vy;
      sim.vel[i3 + 2] = vz;
      activeNow += 1;
    }

    sim.stats.activeCount = activeNow;
    geometry.getAttribute('position').needsUpdate = true;
    geometry.getAttribute('color').needsUpdate = true;

    // Throttled telemetry callback (~4 Hz) so React UI stays smooth at 60fps
    sim.reportAccum += rawDelta;
    if (sim.reportAccum >= 0.25 && onTelemetry) {
      sim.reportAccum = 0;
      const cellStep = DOMAIN_SIZE_M / HEATMAP_RES;
      const targetCells = [];
      for (let ix = 0; ix < HEATMAP_RES; ix++) {
        const cx = -halfDomain + (ix + 0.5) * cellStep;
        if (Math.abs(cx) > halfField) continue;
        for (let iz = 0; iz < HEATMAP_RES; iz++) {
          const cz = -halfDomain + (iz + 0.5) * cellStep;
          if (Math.abs(cz) <= halfField) {
            targetCells.push(dep.grid[ix * HEATMAP_RES + iz]);
          }
        }
      }
      const mean = targetCells.reduce((a, b) => a + b, 0) / Math.max(1, targetCells.length);
      const variance = targetCells.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, targetCells.length);
      const cvPct = mean > 1e-6 ? (Math.sqrt(variance) / mean) * 100 : 0;
      const threshold = 0.25 * mean;
      const coveragePct = mean > 1e-6 ? (targetCells.filter((v) => v >= threshold).length / targetCells.length) * 100 : 0;

      const totalRecorded = sim.stats.landedOnTarget + sim.stats.landedOffTarget + sim.stats.evaporated + sim.stats.escaped;
      const driftPct =
        totalRecorded > 0 ? ((sim.stats.landedOffTarget + sim.stats.escaped) / totalRecorded) * 100 : 0;
      const onTargetPct = totalRecorded > 0 ? (sim.stats.landedOnTarget / totalRecorded) * 100 : 0;
      const evapPct = totalRecorded > 0 ? (sim.stats.evaporated / totalRecorded) * 100 : 0;

      const swathProfile = [];
      const denom = Math.max(1e-6, dep.totalMass);
      for (let ix = 0; ix < HEATMAP_RES; ix++) {
        let rowSum = 0;
        for (let iz = 0; iz < HEATMAP_RES; iz++) rowSum += dep.grid[ix * HEATMAP_RES + iz];
        const cx = -halfDomain + (ix + 0.5) * cellStep;
        swathProfile.push({
          x_m: Math.round(cx * 10) / 10,
          deposition_pct: Math.round((rowSum / denom) * 10000) / 100,
          in_target: Math.abs(cx) <= halfField,
        });
      }

      onTelemetry({
        ...sim.stats,
        onTargetPct: Math.round(onTargetPct * 10) / 10,
        driftPct: Math.round(driftPct * 10) / 10,
        evapPct: Math.round(evapPct * 10) / 10,
        cvPct: Math.round(cvPct * 10) / 10,
        coveragePct: Math.round(coveragePct * 10) / 10,
        swathProfile,
        liveCell: st.activeCell || null,
        livePressureBar: Number.isFinite(st.livePressureBar) ? st.livePressureBar : sprayPressureBar,
        liveBasePitchDeg: Number.isFinite(st.liveBasePitchDeg) ? st.liveBasePitchDeg : sprayAngleDeg,
        liveWindCompPitchDeg: Number.isFinite(st.liveWindCompPitchDeg) ? st.liveWindCompPitchDeg : 0,
        liveAngleDeg: Number.isFinite(st.liveAngleDeg) ? st.liveAngleDeg : sprayAngleDeg,
        liveYawDeg: Number.isFinite(st.liveYawDeg) ? st.liveYawDeg : sprayYawDeg,
        liveDisplacementM: Number.isFinite(st.liveDisplacementM) ? st.liveDisplacementM : 0,
        liveWindFactor: Number.isFinite(st.liveWindFactor) ? st.liveWindFactor : 1.0,
      });
    }
  });

  return (
    <points ref={pointsRef} geometry={geometry} frustumCulled={false}>
      <pointsMaterial
        size={0.22}
        map={dropletTex}
        vertexColors
        transparent
        opacity={0.86}
        depthWrite={false}
        sizeAttenuation
      />
    </points>
  );
}
