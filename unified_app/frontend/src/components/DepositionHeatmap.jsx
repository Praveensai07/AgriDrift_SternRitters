import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { DOMAIN_SIZE_M, FIELD_SIZE_M, HEATMAP_RES } from '../utils/sprayPhysics.js';

/** Convert normalized intensity [0, 1] -> scientific deposition RGBA */
function colorForIntensity(t) {
  if (t <= 0.005) return [0, 0, 0, 0];
  const v = Math.min(1, Math.max(0, t));
  if (v < 0.35) {
    const f = v / 0.35;
    return [Math.round(56 * (1 - f) + 34 * f), Math.round(189 * (1 - f) + 197 * f), Math.round(248 * (1 - f) + 94 * f), Math.round(95 + f * 75)];
  }
  if (v < 0.7) {
    const f = (v - 0.35) / 0.35;
    return [Math.round(34 * (1 - f) + 234 * f), Math.round(197 * (1 - f) + 179 * f), Math.round(94 * (1 - f) + 8 * f), Math.round(170 + f * 40)];
  }
  const f = (v - 0.7) / 0.3;
  return [Math.round(234 * (1 - f) + 220 * f), Math.round(179 * (1 - f) + 38 * f), Math.round(8 * (1 - f) + 38 * f), 220];
}

export default function DepositionHeatmap({ depositionRef, visible = true }) {
  const accumRef = useRef(0);

  const { canvas, ctx, texture } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = HEATMAP_RES;
    c.height = HEATMAP_RES;
    const context = c.getContext('2d');
    const tex = new THREE.CanvasTexture(c);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    return { canvas: c, ctx: context, texture: tex };
  }, []);

  useEffect(() => {
    return () => {
      texture.dispose();
    };
  }, [texture]);

  useFrame((_, rawDelta) => {
    accumRef.current += rawDelta;
    if (accumRef.current < 0.14) return;
    accumRef.current = 0;

    const dep = depositionRef.current;
    if (!dep || !dep.dirty) return;
    dep.dirty = false;

    const img = ctx.createImageData(HEATMAP_RES, HEATMAP_RES);
    let maxVal = 0;
    for (let i = 0; i < dep.grid.length; i++) {
      if (dep.grid[i] > maxVal) maxVal = dep.grid[i];
    }
    const scale = maxVal > 1e-6 ? maxVal : 1;

    // ix -> X (+Right), iz -> Z (+Down in texture UV mapped onto XZ plane rotated -PI/2 around X)
    for (let ix = 0; ix < HEATMAP_RES; ix++) {
      for (let iz = 0; iz < HEATMAP_RES; iz++) {
        const val = dep.grid[ix * HEATMAP_RES + iz];
        const [r, g, b, a] = colorForIntensity(val / scale);
        const pxIdx = (iz * HEATMAP_RES + ix) * 4;
        img.data[pxIdx] = r;
        img.data[pxIdx + 1] = g;
        img.data[pxIdx + 2] = b;
        img.data[pxIdx + 3] = a;
      }
    }
    ctx.putImageData(img, 0, 0);
    texture.needsUpdate = true;
  });

  if (!visible) return null;

  return (
    <mesh rotation={[-Math.PI * 0.5, 0, 0]} position={[0, 0.08, 0]} renderOrder={2}>
      <planeGeometry args={[DOMAIN_SIZE_M, DOMAIN_SIZE_M]} />
      <meshBasicMaterial map={texture} transparent depthWrite={false} opacity={0.82} />
    </mesh>
  );
}

/** Standalone 2D HTML Canvas Heatmap for side-by-side Comparison Panel */
export function MiniHeatmapCanvas({ heatmapData, title, subtitle }) {
  const ref = useRef();

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !heatmapData || !heatmapData.cells) return;
    const ctx = canvas.getContext('2d');
    const size = canvas.width;
    const res = heatmapData.grid_res || heatmapData.cells.length;
    const cells = heatmapData.cells;
    const maxVal = Math.max(0.0001, heatmapData.max_cell_pct || 0.0001);
    const cellPx = size / res;

    // Neutral soil/buffer backdrop
    ctx.fillStyle = '#e2e8e2';
    ctx.fillRect(0, 0, size, size);

    // Draw deposition cells (cells[ix][iz])
    for (let ix = 0; ix < res; ix++) {
      for (let iz = 0; iz < res; iz++) {
        const v = cells[ix][iz] || 0;
        const [r, g, b, a] = colorForIntensity(v / maxVal);
        if (a > 0) {
          ctx.fillStyle = `rgba(${r},${g},${b},${(a / 255).toFixed(2)})`;
          ctx.fillRect(ix * cellPx, iz * cellPx, Math.ceil(cellPx), Math.ceil(cellPx));
        }
      }
    }

    // Draw Target Field boundary box (20m inside 36m domain)
    const dom = heatmapData.domain_size_m || DOMAIN_SIZE_M;
    const fld = heatmapData.field_size_m || FIELD_SIZE_M;
    const marginFrac = (dom - fld) / (2 * dom);
    const bx = marginFrac * size;
    const bw = (fld / dom) * size;
    ctx.strokeStyle = '#14532d';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 3]);
    ctx.strokeRect(bx, bx, bw, bw);
    ctx.setLineDash([]);
  }, [heatmapData]);

  return (
    <div className="subcard">
      <div className="subcard-title">
        <span>{title}</span>
      </div>
      <canvas ref={ref} width={180} height={180} className="heatmap-canvas" />
      <div className="control-hint" style={{ marginTop: 5 }}>
        {subtitle || 'Dashed box: 20×20 m target field inside 36×36 m domain'}
      </div>
    </div>
  );
}
