import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import {
  nozzleDirectionUnit,
  computeCompensatedNozzleAim,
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

    // Smooth 2-axis world-space quaternion gimbal tracking of spray axis
    // Compensates for fuselage pitch/roll so the nozzle always points into wind & onto target
    if (nozzleGimbalRef.current && rootRef.current) {
      let dir;
      let liveAngle = targetAngleDeg;
      let liveYaw = targetYawDeg;

      if (mode === 'agridrift_ai' && autoCompensate) {
        const aim = computeCompensatedNozzleAim({
          droneX: st.x,
          droneY: st.y,
          droneZ: st.z,
          droneVx: st.vx,
          droneVz: st.vz,
          windSpeed,
          windDirection,
          humidity,
          nozzleType,
          pressureBar: sprayPressureBar,
          canopyHeight,
          maxTiltDeg: 82.0,
        });
        dir = aim;
        liveAngle = aim.angleDeg;
        liveYaw = aim.yawDeg;
      } else {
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

      // Export exact world-space nozzle tip position (gimbal pivot + rotated brass tip offset)
      gimbalPivotWorld.current.set(0, GIMBAL_OFFSET_Y, 0).applyQuaternion(rootRef.current.quaternion);
      localTipVec.current.set(0, NOZZLE_TIP_LOCAL_Y, 0).applyQuaternion(currentWorldQuat.current);
      st.nozzleTipX = st.x + gimbalPivotWorld.current.x + localTipVec.current.x;
      st.nozzleTipY = Math.max(0.15, st.y + gimbalPivotWorld.current.y + localTipVec.current.y);
      st.nozzleTipZ = st.z + gimbalPivotWorld.current.z + localTipVec.current.z;

      if (liveTagRef.current) {
        liveTagRef.current.textContent = `${mode === 'conventional' ? 'CONV' : 'AI'} · ${liveAngle.toFixed(1)}° · ${sprayPressureBar.toFixed(2)} bar`;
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

      {/* Direct below-drone cone preview; independent from nozzle gimbal tilt */}
      {showCone && isSpraying && safetyStatus !== 'STOPPED' && (
        <mesh position={[0, -0.72 - coneLength * 0.5, 0]}>
          <coneGeometry args={[coneRadius, coneLength, 24, 1, true]} />
          <meshBasicMaterial
            color={activeSprayColor}
            transparent
            opacity={0.14}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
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
