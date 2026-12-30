import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { windVectorXZ, DOMAIN_SIZE_M } from '../utils/sprayPhysics.js';

function makeLabelTexture(letter) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.beginPath();
  ctx.arc(64, 64, 52, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = letter === 'N' ? '#dc2626' : '#1e293b';
  ctx.stroke();
  ctx.fillStyle = letter === 'N' ? '#dc2626' : '#0f172a';
  ctx.font = 'bold 62px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(letter, 64, 68);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const STREAK_COUNT = 26;

export default function WindIndicator({ windSpeed = 3.0, windDirection = 90.0, isPaused = false }) {
  const arrowGroupRef = useRef();
  const streakRefs = useRef([]);

  const { vx: wx, vz: wz } = windVectorXZ(windSpeed, windDirection);
  const yawRad = Math.atan2(wx, wz); // aligns local +Z with travel vector (wx, wz)
  const arrowColor = windSpeed > 8 ? '#dc2626' : windSpeed > 5 ? '#d97706' : '#0284c7';
  const shaftLen = Math.max(1.2, Math.min(4.8, 1.0 + windSpeed * 0.34));

  // Offline procedural compass ground markers (N, E, S, W)
  const compassTex = useMemo(
    () => ({
      N: makeLabelTexture('N'),
      E: makeLabelTexture('E'),
      S: makeLabelTexture('S'),
      W: makeLabelTexture('W'),
    }),
    []
  );

  // Persistent randomized streak anchors
  const streakSeeds = useMemo(() => {
    const arr = [];
    let s = 2026;
    const r = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    for (let i = 0; i < STREAK_COUNT; i++) {
      arr.push({
        x: (r() - 0.5) * DOMAIN_SIZE_M * 0.85,
        y: 1.4 + r() * 4.5,
        z: (r() - 0.5) * DOMAIN_SIZE_M * 0.85,
        len: 1.4 + r() * 1.6,
      });
    }
    return arr;
  }, []);

  useEffect(() => {
    return () => {
      Object.values(compassTex).forEach((t) => t.dispose());
    };
  }, [compassTex]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    if (arrowGroupRef.current) {
      // Smoothly slerp rotation around Y to match wind travel vector
      const diff = yawRad - arrowGroupRef.current.rotation.y;
      const wrapped = Math.atan2(Math.sin(diff), Math.cos(diff));
      arrowGroupRef.current.rotation.y += wrapped * Math.min(1, dt * 8);
    }

    if (!isPaused && windSpeed > 0.15) {
      const half = DOMAIN_SIZE_M * 0.48;
      for (let i = 0; i < STREAK_COUNT; i++) {
        const mesh = streakRefs.current[i];
        const sd = streakSeeds[i];
        if (!mesh) continue;
        sd.x += wx * dt * 1.4;
        sd.z += wz * dt * 1.4;
        if (sd.x > half) sd.x = -half;
        if (sd.x < -half) sd.x = half;
        if (sd.z > half) sd.z = -half;
        if (sd.z < -half) sd.z = half;
        mesh.position.set(sd.x, sd.y, sd.z);
        mesh.rotation.y = yawRad;
      }
    }
  });

  const dOff = DOMAIN_SIZE_M * 0.5 + 1.4;

  return (
    <group>
      {/* Compass Pole Markers (N=-Z, S=+Z, E=+X, W=-X) */}
      {[
        { pos: [0, 0.05, -dOff], tex: compassTex.N },
        { pos: [0, 0.05, dOff], tex: compassTex.S },
        { pos: [dOff, 0.05, 0], tex: compassTex.E },
        { pos: [-dOff, 0.05, 0], tex: compassTex.W },
      ].map((m, i) => (
        <mesh key={i} position={m.pos} rotation={[-Math.PI * 0.5, 0, 0]}>
          <planeGeometry args={[2.1, 2.1]} />
          <meshBasicMaterial map={m.tex} transparent />
        </mesh>
      ))}

      {/* Elevated 3D Wind Direction Arrow Station (mounted outside NW corner) */}
      <group position={[-14.0, 0, -14.0]}>
        {/* Mast */}
        <mesh position={[0, 2.4, 0]} castShadow>
          <cylinderGeometry args={[0.08, 0.11, 4.8, 10]} />
          <meshStandardMaterial color="#334155" metalness={0.5} roughness={0.4} />
        </mesh>
        <mesh position={[0, 0.12, 0]} receiveShadow>
          <cylinderGeometry args={[0.55, 0.65, 0.24, 12]} />
          <meshStandardMaterial color="#64748b" roughness={0.7} />
        </mesh>

        {/* Rotating Arrow Assembly */}
        <group ref={arrowGroupRef} position={[0, 4.85, 0]}>
          {/* Shaft pointing along +Z */}
          <mesh position={[0, 0, shaftLen * 0.22]} rotation={[Math.PI * 0.5, 0, 0]} castShadow>
            <cylinderGeometry args={[0.11, 0.11, shaftLen, 12]} />
            <meshStandardMaterial color={arrowColor} emissive={arrowColor} emissiveIntensity={0.25} />
          </mesh>
          {/* Arrowhead Cone pointing along +Z */}
          <mesh position={[0, 0, shaftLen * 0.72 + 0.35]} rotation={[Math.PI * 0.5, 0, 0]} castShadow>
            <coneGeometry args={[0.34, 0.85, 14]} />
            <meshStandardMaterial color={arrowColor} emissive={arrowColor} emissiveIntensity={0.35} />
          </mesh>
          {/* Tail Fin */}
          <mesh position={[0, 0, -shaftLen * 0.28]}>
            <boxGeometry args={[0.06, 0.55, 0.45]} />
            <meshStandardMaterial color="#1e293b" />
          </mesh>
        </group>
      </group>

      {/* Subtle Animated Airflow Streamline Streaks */}
      {windSpeed > 0.2 &&
        streakSeeds.map((sd, i) => (
          <mesh
            key={i}
            ref={(el) => {
              streakRefs.current[i] = el;
            }}
            position={[sd.x, sd.y, sd.z]}
            rotation={[0, yawRad, 0]}
          >
            <boxGeometry args={[0.035, 0.035, sd.len * (0.6 + windSpeed * 0.08)]} />
            <meshBasicMaterial
              color={windSpeed > 8 ? '#f87171' : windSpeed > 5 ? '#fbbf24' : '#38bdf8'}
              transparent
              opacity={Math.min(0.45, 0.12 + windSpeed * 0.032)}
              depthWrite={false}
            />
          </mesh>
        ))}
    </group>
  );
}
