import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import {
  getNozzleSpec,
  nozzleDirectionUnit,
  computeTrajectoryCompensation,
  effectiveConeAngleDeg,
  getCellAtWorldXZ,
  getCellSprayProfile,
} from '../utils/sprayPhysics.js';

const ARM_ANGLES = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
const ARM_LEN = 0.88;
const DOWN_VEC = new THREE.Vector3(0, -1, 0);
const GIMBAL_OFFSET_Y = -0.34;
const NOZZLE_TIP_LOCAL_Y = -0.25;

export default function Drone({
  droneStateRef,
  targetAngleDeg,
  targetYawDeg,
  sprayPressureBar,
  coneAngleDeg,
  droneHeight,
  windSpeed = 0,
  windDirection = 0,
  humidity = 55,
  nozzleType = 'flat_fan_11002',
  canopyHeight = 0.85,
  autoCompensate = true,
  autoCellAware = true,
  activeFieldGrid = null,
  cellControlPlan = null,
  isSpraying,
  isPaused,
  safetyStatus,
  showCone,
  showNozzleLabel,
  mode,
  tankLevel = 0.78,
}) {
  const rootRef = useRef();
  const rotorRefs = useRef([]);
  const nozzleGimbalRef = useRef();
  const coneGroupRef = useRef();
  const coneMeshRef = useRef();
  const coneMatRef = useRef();
  const coneQuatRef = useRef(new THREE.Quaternion());
  const coneDirVec = useRef(new THREE.Vector3(0, -1, 0));
  const currentWorldQuat = useRef(new THREE.Quaternion());
  const desiredWorldQuat = useRef(new THREE.Quaternion());
  const parentInvQuat = useRef(new THREE.Quaternion());
  const targetDirVec = useRef(new THREE.Vector3(0, -1, 0));
  const localTipVec = useRef(new THREE.Vector3(0, NOZZLE_TIP_LOCAL_Y, 0));
  const gimbalPivotWorld = useRef(new THREE.Vector3());
  const liveTagRef = useRef();

  const coneLength = Math.max(0.8, Math.min(droneHeight - 0.35, 6.5));
  const coneRadius = Math.tan(((coneAngleDeg * 0.5) * Math.PI) / 180) * coneLength;

  // Status beacon color
  const beaconColor = useMemo(() => {
    if (safetyStatus === 'STOPPED') return '#ef4444';
    if (safetyStatus === 'WARNING') return '#f59e0b';
    if (isSpraying) return '#22c55e';
    return '#64748b';
  }, [safetyStatus, isSpraying]);

  const armPositions = useMemo(
    () =>
      ARM_ANGLES.map((a) => ({
        angle: a,
        x: Math.cos(a) * ARM_LEN,
        z: Math.sin(a) * ARM_LEN,
      })),
    []
  );

  // Reusable small materials cleaned up properly
  const materials = useMemo(() => {
    return {
      carbon: new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.45, roughness: 0.38 }),
      accentGreen: new THREE.MeshStandardMaterial({ color: '#15803d', metalness: 0.28, roughness: 0.4 }),
      metal: new THREE.MeshStandardMaterial({ color: '#94a3b8', metalness: 0.75, roughness: 0.25 }),
      tankGlass: new THREE.MeshStandardMaterial({
        color: '#bae6fd',
        transparent: true,
        opacity: 0.42,
        roughness: 0.15,
        metalness: 0.05,
      }),
      liquid: new THREE.MeshStandardMaterial({
        color: '#0284c7',
        transparent: true,
        opacity: 0.72,
        roughness: 0.2,
      }),
      rotorBlade: new THREE.MeshStandardMaterial({ color: '#0f172a', metalness: 0.2, roughness: 0.5 }),
      rotorDisc: new THREE.MeshBasicMaterial({
        color: '#cbd5e1',
        transparent: true,
        opacity: 0.20,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    };
  }, []);

  useEffect(() => {
    return () => {
      Object.values(materials).forEach((m) => m.dispose());
    };
  }, [materials]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const st = droneStateRef.current;

    if (rootRef.current) {
      rootRef.current.position.set(st.x, st.y, st.z);
      // Slight gentle forward pitch tilt & subtle roll damping for realism
      const movePitch = isPaused ? 0 : Math.sign(st.vz) * 0.04;
      rootRef.current.rotation.set(movePitch, 0, Math.sin(st.simTime * 2.2) * 0.012);
    }

    // Spin 4 twin-blade rotors (opposite directions on diagonal pairs)
    const spinSpeed = isPaused ? 2.5 : isSpraying ? 34.0 : 22.0;
    for (let i = 0; i < 4; i++) {
      const r = rotorRefs.current[i];
      if (r) {
        r.rotation.y += (i % 2 === 0 ? 1 : -1) * spinSpeed * dt;
      }
    }

    // Smooth 2-axis world-space quaternion gimbal tracking + cell-aware spray control
    if (nozzleGimbalRef.current && rootRef.current) {
      const nozzle = getNozzleSpec(nozzleType);
      const cell = getCellAtWorldXZ(activeFieldGrid, st.x, st.z);
      st.activeCell = cell;

      let dir;
      let liveAngle = targetAngleDeg;
      let liveYaw = targetYawDeg;
      let livePressure = sprayPressureBar;
      let liveBasePitch = 0;
      let liveWindCompPitch = 0;
      let liveDispM = 0;
      let liveWindFactor = 1.0 + 0.08 * windSpeed;
      let liveEmitMult = 1.0;
      let liveConeOpacity = 0.14;
      let liveConeScale = 1.0;

      if (mode === 'agridrift_ai' && autoCompensate && autoCellAware) {
        // Prefer Python-computed cell control plan when available; fallback to local JS physics
        let targetPressure;
        let targetBasePitch;
        let targetEmitMult;
        let targetConeOpacity;
        let targetConeScale;
        let pyCell = null;

        if (cellControlPlan?.cellsMap && cell) {
          pyCell = cellControlPlan.cellsMap.get(`${cell.row}_${cell.col}`) || null;
        }

        if (pyCell) {
          targetPressure = pyCell.target_pressure;
          targetBasePitch = pyCell.base_pitch_deg;
          targetEmitMult = pyCell.emit_multiplier;
          targetConeOpacity = pyCell.cone_opacity;
          targetConeScale = pyCell.cone_scale;
        } else {
          const profile = getCellSprayProfile(cell, nozzle, sprayPressureBar);
          targetPressure = profile.targetPressure;
          targetBasePitch = profile.basePitchDeg;
          targetEmitMult = profile.emitMultiplier;
          targetConeOpacity = profile.coneOpacity;
          targetConeScale = profile.coneScale;
        }

        const lerpRate = isPaused ? 1.0 : Math.min(1.0, dt * 4.5);

        // Smoothly ramp pump pressure & base pitch between Weed / Normal / Dense cells
        if (!Number.isFinite(st.livePressureBar)) st.livePressureBar = targetPressure;
        if (!Number.isFinite(st.liveBasePitchDeg)) st.liveBasePitchDeg = targetBasePitch;
        if (!Number.isFinite(st.liveEmitMultiplier)) st.liveEmitMultiplier = targetEmitMult;
        if (!Number.isFinite(st.liveConeOpacity)) st.liveConeOpacity = targetConeOpacity;
        if (!Number.isFinite(st.liveConeScale)) st.liveConeScale = targetConeScale;

        st.livePressureBar += (targetPressure - st.livePressureBar) * lerpRate;
        st.liveBasePitchDeg += (targetBasePitch - st.liveBasePitchDeg) * lerpRate;
        st.liveEmitMultiplier += (targetEmitMult - st.liveEmitMultiplier) * lerpRate;
        st.liveConeOpacity += (targetConeOpacity - st.liveConeOpacity) * lerpRate;
        st.liveConeScale += (targetConeScale - st.liveConeScale) * lerpRate;

        livePressure = st.livePressureBar;
        liveBasePitch = st.liveBasePitchDeg;
        liveEmitMult = st.liveEmitMultiplier;
        liveConeOpacity = st.liveConeOpacity;
        liveConeScale = st.liveConeScale;

        if (pyCell) {
          liveAngle = pyCell.final_pitch_deg;
          liveWindCompPitch = pyCell.wind_comp_pitch_deg;
          liveYaw = pyCell.yaw_deg;
          liveDispM = pyCell.displacement_m;
          liveWindFactor = pyCell.wind_speed_factor;
          dir = nozzleDirectionUnit(liveAngle, liveYaw);
        } else {
          const aim = computeTrajectoryCompensation({
            droneX: st.x,
            droneY: st.y,
            droneZ: st.z,
            droneVx: st.vx,
            droneVz: st.vz,
            windSpeed,
            windDirection,
            humidity,
            nozzleType,
            pressureBar: livePressure,
            canopyHeight,
            cellBasePitchDeg: liveBasePitch,
            maxTiltDeg: 82.0,
          });
          dir = aim;
          liveAngle = aim.finalPitchDeg;
          liveWindCompPitch = aim.windCompPitchDeg;
          liveYaw = aim.yawDeg;
          liveDispM = aim.displacementM;
          liveWindFactor = aim.windSpeedFactor;
        }
      } else {
        st.livePressureBar = sprayPressureBar;
        st.liveBasePitchDeg = targetAngleDeg;
        st.liveEmitMultiplier = 1.0;
        st.liveConeOpacity = 0.14;
        st.liveConeScale = 1.0;
        dir = nozzleDirectionUnit(targetAngleDeg, targetYawDeg);
      }

      targetDirVec.current.set(dir.x, dir.y, dir.z).normalize();
      desiredWorldQuat.current.setFromUnitVectors(DOWN_VEC, targetDirVec.current);
      const slerpRate = isPaused ? 1.0 : Math.min(1.0, dt * 10.0);
      currentWorldQuat.current.slerp(desiredWorldQuat.current, slerpRate);

      // Convert desired world-space orientation into local gimbal quaternion relative to drone fuselage
      parentInvQuat.current.copy(rootRef.current.quaternion).invert();
      nozzleGimbalRef.current.quaternion.copy(parentInvQuat.current).multiply(currentWorldQuat.current);

      // Export exact world-space gimbal direction vector for particle emission
      targetDirVec.current.copy(DOWN_VEC).applyQuaternion(currentWorldQuat.current).normalize();
      st.nozzleDirX = targetDirVec.current.x;
      st.nozzleDirY = targetDirVec.current.y;
      st.nozzleDirZ = targetDirVec.current.z;
      st.liveAngleDeg = liveAngle;
      st.liveYawDeg = liveYaw;
      st.liveBasePitchDeg = liveBasePitch;
      st.liveWindCompPitchDeg = liveWindCompPitch;
      st.liveDisplacementM = liveDispM;
      st.liveWindFactor = liveWindFactor;
      st.livePressureBar = livePressure;
      st.liveEmitMultiplier = liveEmitMult;

      // Keep spray cone gently tilted directly below the drone (max 10° visual tilt)
      if (coneGroupRef.current) {
        const gentleTiltDeg = Math.min(10.0, liveAngle * 0.16);
        const coneDir = nozzleDirectionUnit(gentleTiltDeg, liveYaw);
        coneDirVec.current.set(coneDir.x, coneDir.y, coneDir.z).normalize();
        coneQuatRef.current.setFromUnitVectors(DOWN_VEC, coneDirVec.current);
        coneGroupRef.current.quaternion.copy(parentInvQuat.current).multiply(coneQuatRef.current);
      }

      // Dynamically resize & fade the spray cone to match cell profile & live pressure
      if (coneMeshRef.current && coneMatRef.current) {
        const dynConeDeg = effectiveConeAngleDeg(nozzle, Math.max(0.5, livePressure));
        const baseRad = Math.max(0.25, Math.tan(((dynConeDeg * 0.5) * Math.PI) / 180) * coneLength);
        const targetRad = baseRad * liveConeScale;
        const scaleR = Math.max(0.25, targetRad / Math.max(0.1, coneRadius));
        coneMeshRef.current.scale.set(scaleR, 1, scaleR);
        coneMatRef.current.opacity = liveConeOpacity;
        const cellHex = cell?.type === 'Weed' ? '#f59e0b' : cell?.type === 'Dense' ? '#06b6d4' : '#0ea5e9';
        coneMatRef.current.color.set(safetyStatus === 'WARNING' ? '#f59e0b' : mode === 'conventional' ? '#64748b' : cellHex);
      }

      // Export exact world-space nozzle tip position (gimbal pivot + rotated brass tip offset)
      gimbalPivotWorld.current.set(0, GIMBAL_OFFSET_Y, 0).applyQuaternion(rootRef.current.quaternion);
      localTipVec.current.set(0, NOZZLE_TIP_LOCAL_Y, 0).applyQuaternion(currentWorldQuat.current);
      st.nozzleTipX = st.x + gimbalPivotWorld.current.x + localTipVec.current.x;
      st.nozzleTipY = Math.max(0.15, st.y + gimbalPivotWorld.current.y + localTipVec.current.y);
      st.nozzleTipZ = st.z + gimbalPivotWorld.current.z + localTipVec.current.z;

      if (liveTagRef.current) {
        const tagMode = mode === 'conventional' ? 'CONV' : autoCellAware && cell ? cell.sprayMode.toUpperCase() : 'AI';
        liveTagRef.current.textContent = `${tagMode} · ${liveAngle.toFixed(1)}° · ${livePressure.toFixed(2)} bar`;
      }
    }

  });

  const activeSprayColor =
    safetyStatus === 'WARNING' ? '#f59e0b' : mode === 'conventional' ? '#64748b' : '#0ea5e9';

  return (
    <group ref={rootRef} position={[0, droneHeight, 0]}>
      {/* Central Fuselage Lower Plate */}
      <mesh material={materials.carbon} castShadow receiveShadow position={[0, 0.04, 0]}>
        <cylinderGeometry args={[0.38, 0.34, 0.14, 8]} />
      </mesh>

      {/* Agricultural Green Top Canopy Shell */}
      <mesh material={materials.accentGreen} castShadow position={[0, 0.14, 0]}>
        <boxGeometry args={[0.56, 0.10, 0.64]} />
      </mesh>

      {/* DriftGuard Retrofit Controller Module (Front Bay) */}
      <mesh material={materials.carbon} castShadow position={[0, 0.11, 0.36]}>
        <boxGeometry args={[0.30, 0.09, 0.14]} />
      </mesh>
      <mesh position={[0, 0.16, 0.38]}>
        <cylinderGeometry args={[0.032, 0.032, 0.04, 12]} />
        <meshStandardMaterial color="#0d9488" emissive="#0d9488" emissiveIntensity={0.6} />
      </mesh>

      {/* Status LED Beacon */}
      <mesh position={[0, 0.22, -0.18]}>
        <sphereGeometry args={[0.055, 16, 16]} />
        <meshStandardMaterial color={beaconColor} emissive={beaconColor} emissiveIntensity={1.6} />
      </mesh>

      {/* 4 Diagonal Carbon Arms, Motor Pods & Spinning Rotors */}
      {armPositions.map((arm, idx) => (
        <group key={idx}>
          {/* Carbon Tube Arm */}
          <mesh
            material={materials.carbon}
            castShadow
            position={[arm.x * 0.5, 0.06, arm.z * 0.5]}
            rotation={[0, -arm.angle, Math.PI * 0.5]}
          >
            <cylinderGeometry args={[0.034, 0.038, ARM_LEN, 10]} />
          </mesh>

          {/* Motor Pod */}
          <group position={[arm.x, 0.10, arm.z]}>
            <mesh material={materials.metal} castShadow>
              <cylinderGeometry args={[0.095, 0.105, 0.08, 16]} />
            </mesh>
            {/* Accent Ring */}
            <mesh material={materials.accentGreen} position={[0, -0.02, 0]}>
              <torusGeometry args={[0.115, 0.014, 8, 20]} />
            </mesh>
            {/* Spinning Propellers + Motion Blur Disc */}
            <group
              ref={(el) => {
                rotorRefs.current[idx] = el;
              }}
              position={[0, 0.065, 0]}
            >
              <mesh material={materials.rotorBlade} castShadow>
                <boxGeometry args={[0.92, 0.015, 0.068]} />
              </mesh>
              <mesh material={materials.rotorBlade} position={[0, 0.012, 0]}>
                <cylinderGeometry args={[0.04, 0.045, 0.04, 12]} />
              </mesh>
              <mesh material={materials.rotorDisc} rotation={[-Math.PI * 0.5, 0, 0]}>
                <circleGeometry args={[0.47, 24]} />
              </mesh>
            </group>
          </group>
        </group>
      ))}

      {/* Twin-Skid Landing Gear */}
      {[-0.36, 0.36].map((xSide, i) => (
        <group key={i}>
          {/* Vertical Struts */}
          <mesh material={materials.carbon} castShadow position={[xSide * 0.85, -0.22, 0.24]} rotation={[0, 0, xSide > 0 ? 0.18 : -0.18]}>
            <cylinderGeometry args={[0.022, 0.022, 0.48, 8]} />
          </mesh>
          <mesh material={materials.carbon} castShadow position={[xSide * 0.85, -0.22, -0.24]} rotation={[0, 0, xSide > 0 ? 0.18 : -0.18]}>
            <cylinderGeometry args={[0.022, 0.022, 0.48, 8]} />
          </mesh>
          {/* Horizontal Skid Runner */}
          <mesh material={materials.carbon} castShadow position={[xSide, -0.45, 0]} rotation={[Math.PI * 0.5, 0, 0]}>
            <cylinderGeometry args={[0.028, 0.028, 1.08, 10]} />
          </mesh>
        </group>
      ))}

      {/* Translucent Spray Tank */}
      <group position={[0, -0.16, 0]}>
        <mesh material={materials.tankGlass} castShadow>
          <boxGeometry args={[0.48, 0.24, 0.50]} />
        </mesh>
        {/* Liquid Volume Inside Tank */}
        <mesh
          material={materials.liquid}
          position={[0, -0.10 + 0.10 * tankLevel, 0]}
        >
          <boxGeometry args={[0.43, Math.max(0.02, 0.20 * tankLevel), 0.45]} />
        </mesh>
        {/* Pump / Manifold Housing */}
        <mesh material={materials.metal} position={[0, -0.15, 0]}>
          <cylinderGeometry args={[0.065, 0.065, 0.08, 12]} />
        </mesh>
      </group>

      {/* 2-Axis Articulated Gimbal Spray Nozzle */}
      <group ref={nozzleGimbalRef} position={[0, -0.34, 0]}>
        {/* Gimbal Yoke */}
        <mesh material={materials.metal} position={[0, -0.05, 0]}>
          <cylinderGeometry args={[0.045, 0.045, 0.10, 12]} />
        </mesh>
        {/* Servo Accent Band */}
        <mesh material={materials.accentGreen} position={[0, -0.11, 0]}>
          <cylinderGeometry args={[0.056, 0.056, 0.05, 14]} />
        </mesh>
        {/* Nozzle Stem & Brass Tip */}
        <mesh material={materials.metal} position={[0, -0.18, 0]}>
          <cylinderGeometry args={[0.026, 0.018, 0.11, 12]} />
        </mesh>
        <mesh position={[0, -0.25, 0]}>
          <coneGeometry args={[0.036, 0.06, 12]} />
          <meshStandardMaterial color="#ca8a04" metalness={0.7} roughness={0.3} />
        </mesh>

        {/* Direction Indicator Arrow Tip (tiny vector needle along spray axis) */}
        <mesh position={[0, -0.44, 0]} rotation={[Math.PI, 0, 0]}>
          <coneGeometry args={[0.045, 0.11, 8]} />
          <meshBasicMaterial color={mode === 'conventional' ? '#475569' : '#16a34a'} />
        </mesh>
      </group>

      {/* Spray Cone anchored directly below the drone with gentle clamped tilt (≤ 10°) */}
      {showCone && isSpraying && safetyStatus !== 'STOPPED' && (
        <group ref={coneGroupRef} position={[0, -0.62, 0]}>
          <mesh ref={coneMeshRef} position={[0, -coneLength * 0.5, 0]}>
            <coneGeometry args={[coneRadius, coneLength, 24, 1, true]} />
            <meshBasicMaterial
              ref={coneMatRef}
              color={activeSprayColor}
              transparent
              opacity={0.14}
              side={THREE.DoubleSide}
              depthWrite={false}
            />
          </mesh>
        </group>
      )}

      {/* Compact Floating Telemetry Badge */}
      {showNozzleLabel && (
        <Html position={[0.68, 0.42, 0]} center distanceFactor={14}>
          <div className="nozzle-tag" ref={liveTagRef}>
            {mode === 'conventional' ? 'CONV' : 'AI'} · {targetAngleDeg.toFixed(1)}° · {sprayPressureBar.toFixed(2)} bar
          </div>
        </Html>
      )}
    </group>
  );
}
