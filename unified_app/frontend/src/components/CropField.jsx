import React, { useMemo, useRef, useEffect, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  CROP_CATALOG,
  FIELD_SIZE_M,
  DOMAIN_SIZE_M,
  buildFlightPath,
  windVectorXZ,
} from '../utils/sprayPhysics.js';

function createSoilTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#6f5a44';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle agricultural tillage furrows along Z
  for (let x = 0; x < 512; x += 8) {
    const shade = (Math.sin((x / 512) * Math.PI * 36) + 1) * 0.5;
    const r = Math.round(98 + shade * 24);
    const g = Math.round(79 + shade * 19);
    const b = Math.round(58 + shade * 14);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(x, 0, 8, 512);
  }
  // Organic speckles
  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 4500; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(60,44,30,0.22)' : 'rgba(145,120,90,0.18)';
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export default function CropField({
  cropType = 'paddy',
  growthStage = 'flowering',
  windSpeed = 3.0,
  windDirection = 90.0,
  droneHeight = 3.0,
  showGrid = true,
  isPaused = false,
  activeRunId = null,
  sprayPlan = null,
}) {
  const instRef = useRef();
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const timeRef = useRef(0);
  const [runGroundTex, setRunGroundTex] = useState(null);

  const cropSpec = CROP_CATALOG[cropType] || CROP_CATALOG.paddy;
  const canopyH = cropSpec.canopy_height_m[growthStage] || 0.85;
  const cropColor = cropSpec.colors[growthStage] || '#3f8a36';

  const soilTex = useMemo(() => createSoilTexture(), []);

  // Load Model 1 density grid PNG as ground texture when an active run is present
  useEffect(() => {
    if (!activeRunId) {
      setRunGroundTex((prev) => {
        if (prev) prev.dispose();
        return null;
      });
      return;
    }
    let cancelled = false;
    const loader = new THREE.TextureLoader();
    loader.load(
      `/runs/${activeRunId}/weedy_rice_density_grid.png`,
      (tex) => {
        if (cancelled) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        setRunGroundTex((prev) => {
          if (prev) prev.dispose();
          return tex;
        });
      },
      undefined,
      () => {
        if (!cancelled) setRunGroundTex(null);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [activeRunId]);

  // Build instanced crop layout inside the 20m x 20m target plot (clean furrows)
  const cropLayout = useMemo(() => {
    const half = FIELD_SIZE_M / 2 - 0.55;
    const rows = 26;
    const cols = 30;
    const items = [];
    let seed = 9001;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let r = 0; r < rows; r++) {
      const x = -half + (r / (rows - 1)) * (half * 2);
      for (let c = 0; c < cols; c++) {
        const z = -half + (c / (cols - 1)) * (half * 2);
        items.push({
          x: x + (rand() - 0.5) * 0.14,
          z: z + (rand() - 0.5) * 0.14,
          scaleXZ: 0.72 + rand() * 0.42,
          scaleY: 0.78 + rand() * 0.40,
          rotY: rand() * Math.PI * 2,
          phase: rand() * Math.PI * 2,
        });
      }
    }
    return items;
  }, []);

  // Shared crossed cone/tuft crop geometry
  const cropGeo = useMemo(() => {
    const g = new THREE.ConeGeometry(0.28, 1.0, 5);
    g.translate(0, 0.5, 0);
    return g;
  }, []);

  // Target field dashed boundary & flight path line geometries
  const targetBorderGeo = useMemo(() => {
    const h = FIELD_SIZE_M / 2;
    const pts = [
      new THREE.Vector3(-h, 0.06, -h),
      new THREE.Vector3(h, 0.06, -h),
      new THREE.Vector3(h, 0.06, h),
      new THREE.Vector3(-h, 0.06, h),
      new THREE.Vector3(-h, 0.06, -h),
    ];
    return new THREE.BufferGeometry().setFromPoints(pts);
  }, []);

  const flightPathPoints = useMemo(() => buildFlightPath(droneHeight), [droneHeight]);
  const flightPathGeo = useMemo(() => {
    const pts = flightPathPoints.map((p) => new THREE.Vector3(p.x, p.y, p.z));
    return new THREE.BufferGeometry().setFromPoints(pts);
  }, [flightPathPoints]);

  const targetBorderObj = useMemo(() => {
    const mat = new THREE.LineBasicMaterial({ color: '#15803d' });
    return new THREE.Line(targetBorderGeo, mat);
  }, [targetBorderGeo]);

  const flightPathObj = useMemo(() => {
    const mat = new THREE.LineBasicMaterial({ color: '#0284c7', transparent: true, opacity: 0.72 });
    return new THREE.Line(flightPathGeo, mat);
  }, [flightPathGeo]);

  useEffect(() => {
    return () => {
      soilTex.dispose();
      cropGeo.dispose();
      targetBorderGeo.dispose();
    };
  }, [soilTex, cropGeo, targetBorderGeo]);

  useEffect(() => {
    return () => {
      flightPathGeo.dispose();
      flightPathObj.material.dispose();
    };
  }, [flightPathGeo, flightPathObj]);

  useEffect(() => {
    return () => targetBorderObj.material.dispose();
  }, [targetBorderObj]);

  // Map spray_plan.json cells into a lookup by (row, col)
  const cellLookup = useMemo(() => {
    if (!sprayPlan?.cells || !Array.isArray(sprayPlan.cells)) return null;
    const rows = sprayPlan.grid_rows || 10;
    const cols = sprayPlan.grid_cols || 10;
    const map = new Map();
    for (const cell of sprayPlan.cells) {
      map.set(`${cell.row}_${cell.col}`, cell);
    }
    return { rows, cols, map };
  }, [sprayPlan]);

  // Initial instance color variation (healthy crop vs. weedy rice from spray_plan.json when active)
  useEffect(() => {
    const mesh = instRef.current;
    if (!mesh) return;
    const base = new THREE.Color(cropColor);
    const healthyHigh = new THREE.Color('#2d6a4f');
    const healthyMed = new THREE.Color('#74a857');
    const weedyLow = new THREE.Color('#e29a2b');
    const weedyHeavy = new THREE.Color('#d63b3b');
    const tmp = new THREE.Color();
    const half = FIELD_SIZE_M / 2;

    for (let i = 0; i < cropLayout.length; i++) {
      const f = 0.86 + ((i * 37) % 100) / 360;
      if (cellLookup) {
        const it = cropLayout[i];
        const col = Math.min(cellLookup.cols - 1, Math.max(0, Math.floor(((it.x + half) / FIELD_SIZE_M) * cellLookup.cols)));
        const row = Math.min(cellLookup.rows - 1, Math.max(0, Math.floor(((it.z + half) / FIELD_SIZE_M) * cellLookup.rows)));
        const cell = cellLookup.map.get(`${row}_${col}`);
        if (cell) {
          const wf = Number(cell.weed_fraction || 0);
          if (cell.final_label === 'NO_SPRAY' || wf >= 0.6) {
            tmp.copy(weedyHeavy).multiplyScalar(0.9 + (i % 17) * 0.012);
          } else if (cell.final_label === 'LOW_SPRAY' || wf >= 0.35) {
            tmp.copy(weedyLow).multiplyScalar(0.9 + (i % 17) * 0.012);
          } else if (cell.final_label === 'MEDIUM_SPRAY') {
            tmp.copy(healthyMed).multiplyScalar(0.88 + (i % 17) * 0.014);
          } else {
            tmp.copy(healthyHigh).multiplyScalar(0.9 + (i % 17) * 0.014);
          }
          mesh.setColorAt(i, tmp);
          continue;
        }
      }
      tmp.copy(base).multiplyScalar(f);
      mesh.setColorAt(i, tmp);
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [cropColor, cropLayout, cellLookup]);

  useFrame((_, rawDelta) => {
    const mesh = instRef.current;
    if (!mesh) return;
    const dt = Math.min(rawDelta, 0.05);
    if (!isPaused) timeRef.current += dt;
    const t = timeRef.current;

    const { vx: wx, vz: wz } = windVectorXZ(windSpeed, windDirection);
    const swayAmp = Math.min(0.28, windSpeed * 0.022);
    const wLen = Math.hypot(wx, wz) || 1;
    const dirX = wx / wLen;
    const dirZ = wz / wLen;

    for (let i = 0; i < cropLayout.length; i++) {
      const it = cropLayout[i];
      const wave = 0.65 + 0.35 * Math.sin(t * (1.8 + windSpeed * 0.25) + it.x * 0.3 + it.phase);
      const tilt = swayAmp * wave;
      dummy.position.set(it.x, 0.02, it.z);
      dummy.rotation.set(dirZ * tilt, it.rotY, -dirX * tilt);
      dummy.scale.set(it.scaleXZ, canopyH * it.scaleY, it.scaleXZ);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  const halfF = FIELD_SIZE_M / 2;

  return (
    <group>
      {/* Distant Meadow Skirt */}
      <mesh rotation={[-Math.PI * 0.5, 0, 0]} position={[0, -0.05, 0]} receiveShadow>
        <planeGeometry args={[180, 180]} />
        <meshStandardMaterial color="#b7ccb0" roughness={0.95} />
      </mesh>

      {/* Off-Target Capture Domain Buffer Surface (36m x 36m) */}
      <mesh rotation={[-Math.PI * 0.5, 0, 0]} position={[0, -0.015, 0]} receiveShadow>
        <planeGeometry args={[DOMAIN_SIZE_M, DOMAIN_SIZE_M]} />
        <meshStandardMaterial color="#d4c7a9" roughness={0.92} />
      </mesh>

      {/* Target Agricultural Soil Bed (20m x 20m) */}
      <mesh rotation={[-Math.PI * 0.5, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <planeGeometry args={[FIELD_SIZE_M, FIELD_SIZE_M]} />
        <meshStandardMaterial map={runGroundTex || soilTex} roughness={0.92} />
      </mesh>

      {/* Raised Earthen Bunds Around Target Field */}
      {[
        { pos: [0, 0.08, -halfF - 0.16], size: [FIELD_SIZE_M + 0.64, 0.16, 0.32] },
        { pos: [0, 0.08, halfF + 0.16], size: [FIELD_SIZE_M + 0.64, 0.16, 0.32] },
        { pos: [-halfF - 0.16, 0.08, 0], size: [0.32, 0.16, FIELD_SIZE_M] },
        { pos: [halfF + 0.16, 0.08, 0], size: [0.32, 0.16, FIELD_SIZE_M] },
      ].map((b, i) => (
        <mesh key={i} position={b.pos} receiveShadow castShadow>
          <boxGeometry args={b.size} />
          <meshStandardMaterial color="#8d7253" roughness={0.95} />
        </mesh>
      ))}

      {/* Corner Posts Marking Target Crop Zone */}
      {[
        [-halfF, -halfF],
        [halfF, -halfF],
        [halfF, halfF],
        [-halfF, halfF],
      ].map(([cx, cz], i) => (
        <group key={i} position={[cx, 0, cz]}>
          <mesh position={[0, 0.55, 0]} castShadow>
            <cylinderGeometry args={[0.07, 0.08, 1.1, 8]} />
            <meshStandardMaterial color="#ffffff" roughness={0.5} />
          </mesh>
          <mesh position={[0, 1.05, 0]}>
            <cylinderGeometry args={[0.08, 0.08, 0.18, 8]} />
            <meshStandardMaterial color="#15803d" />
          </mesh>
        </group>
      ))}

      {/* Crisp Target Boundary Line */}
      <primitive object={targetBorderObj} />

      {/* Optional Domain Analysis Grid Overlay */}
      {showGrid && (
        <gridHelper
          args={[DOMAIN_SIZE_M, 24, '#64748b', '#94a3b8']}
          position={[0, 0.03, 0]}
        />
      )}

      {/* Instanced 3D Agricultural Crops */}
      <instancedMesh
        ref={instRef}
        args={[cropGeo, undefined, cropLayout.length]}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial roughness={0.78} metalness={0.02} />
      </instancedMesh>

      {/* Drone Multi-Pass Flight Path Trajectory */}
      <primitive object={flightPathObj} />
      {flightPathPoints.map((pt, i) => (
        <mesh key={i} position={[pt.x, pt.y, pt.z]}>
          <sphereGeometry args={[0.13, 10, 10]} />
          <meshBasicMaterial
            color={i === 0 ? '#16a34a' : i === flightPathPoints.length - 1 ? '#dc2626' : '#0284c7'}
          />
        </mesh>
      ))}
    </group>
  );
}
