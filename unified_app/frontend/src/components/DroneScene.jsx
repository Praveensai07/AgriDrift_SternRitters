import React, { useRef, useEffect, useState, useMemo, Component } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import Drone from './Drone.jsx';
import CropField from './CropField.jsx';
import WindIndicator from './WindIndicator.jsx';
import SprayParticles from './SprayParticles.jsx';
import DepositionHeatmap from './DepositionHeatmap.jsx';
import { CROP_CATALOG, HEATMAP_RES, buildFlightPath, buildActiveFieldGrid } from '../utils/sprayPhysics.js';

class SceneErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, message: error?.message || 'WebGL rendering error' };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="error-card">
          <strong>3D Viewport Fallback:</strong> {this.state.message}
          <p style={{ marginTop: 6, fontSize: 12 }}>
            Ensure WebGL hardware acceleration is enabled in your browser.
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

const CAMERA_PRESETS = {
  perspective: { pos: [17, 12.5, 21], target: [0, 1.2, 0] },
  top: { pos: [0.01, 34, 0.01], target: [0, 0, 0] },
  side: { pos: [0, 4.8, 22], target: [0, 1.6, 0] },
  nozzle: { pos: [3.5, 4.2, 4.5], target: [0, 2.8, 0], followDrone: true },
};

function CameraController({ preset, presetSeq, droneStateRef, controlsRef }) {
  const { camera } = useThree();
  const desiredPos = useRef(new THREE.Vector3(17, 12.5, 21));
  const desiredTarget = useRef(new THREE.Vector3(0, 1.2, 0));
  const transitionTimer = useRef(0);

  useEffect(() => {
    transitionTimer.current = 1.1;
  }, [preset, presetSeq]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const p = CAMERA_PRESETS[preset] || CAMERA_PRESETS.perspective;
    const st = droneStateRef.current;

    if (p.followDrone) {
      desiredTarget.current.set(st.x, st.y - 0.35, st.z);
      desiredPos.current.set(st.x + 2.8, st.y + 0.45, st.z + 3.2);
      camera.position.lerp(desiredPos.current, Math.min(1, dt * 4.5));
      if (controlsRef.current) {
        controlsRef.current.target.lerp(desiredTarget.current, Math.min(1, dt * 5.5));
        controlsRef.current.update();
      }
      return;
    }

    if (transitionTimer.current > 0) {
      transitionTimer.current -= dt;
      desiredPos.current.set(...p.pos);
      desiredTarget.current.set(...p.target);
      camera.position.lerp(desiredPos.current, Math.min(1, dt * 5.0));
      if (controlsRef.current) {
        controlsRef.current.target.lerp(desiredTarget.current, Math.min(1, dt * 5.0));
        controlsRef.current.update();
      }
    }
  });

  return null;
}

function FlightRunner({ droneStateRef, droneHeight, droneSpeed, simSpeed, isPaused, resetToken }) {
  const segRef = useRef({ index: 0, progress: 0 });
  const waypointsRef = useRef(buildFlightPath(droneHeight));

  useEffect(() => {
    waypointsRef.current = buildFlightPath(droneHeight);
  }, [droneHeight]);

  useEffect(() => {
    segRef.current = { index: 0, progress: 0 };
    const pts = buildFlightPath(droneHeight);
    droneStateRef.current.x = pts[0].x;
    droneStateRef.current.y = droneHeight;
    droneStateRef.current.z = pts[0].z;
    droneStateRef.current.vx = 0;
    droneStateRef.current.vz = 0;
    droneStateRef.current.simTime = 0;
  }, [resetToken, droneHeight, droneStateRef]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05) * simSpeed;
    const st = droneStateRef.current;
    st.y = droneHeight;
    if (isPaused) {
      st.vx = 0;
      st.vz = 0;
      return;
    }
    st.simTime += dt;

    const pts = waypointsRef.current;
    if (!pts || pts.length < 2) return;

    let idx = segRef.current.index;
    const pA = pts[idx];
    const pB = pts[(idx + 1) % pts.length];
    const dx = pB.x - pA.x;
    const dz = pB.z - pA.z;
    const dist = Math.hypot(dx, dz) || 1;
    const step = (droneSpeed * dt) / dist;

    segRef.current.progress += step;
    if (segRef.current.progress >= 1) {
      segRef.current.progress = 0;
      segRef.current.index = (idx + 1) % pts.length;
    }

    const t = segRef.current.progress;
    const currA = pts[segRef.current.index];
    const currB = pts[(segRef.current.index + 1) % pts.length];
    const ddx = currB.x - currA.x;
    const ddz = currB.z - currA.z;
    const dLen = Math.hypot(ddx, ddz) || 1;

    st.x = currA.x + ddx * t;
    st.z = currA.z + ddz * t;
    st.vx = (ddx / dLen) * droneSpeed;
    st.vz = (ddz / dLen) * droneSpeed;
  });

  return null;
}

export default function DroneScene({
  params,
  effectiveAngle,
  effectiveYaw,
  effectivePressure,
  coneAngleDeg,
  autoCompensate,
  autoCellAware = true,
  isSpraying,
  isPaused,
  safetyStatus,
  mode,
  resetToken,
  showGrid,
  showCone,
  showHeatmap,
  showNozzleLabel,
  liveTelemetry,
  onTelemetry,
  activeRunId = null,
  sprayPlan = null,
  weedResult = null,
  cellControlPlan = null,
}) {
  const [preset, setPreset] = useState('perspective');
  const [presetSeq, setPresetSeq] = useState(0);
  const controlsRef = useRef();
  const activeFieldGrid = useMemo(
    () => buildActiveFieldGrid({ sprayPlan, weedResult }),
    [sprayPlan, weedResult]
  );

  const initialPts = buildFlightPath(params.drone_height);
  const droneStateRef = useRef({
    x: initialPts[0].x,
    y: params.drone_height,
    z: initialPts[0].z,
    vx: 0,
    vz: 0,
    nozzleTipX: initialPts[0].x,
    nozzleTipY: params.drone_height - 0.59,
    nozzleTipZ: initialPts[0].z,
    nozzleDirX: 0,
    nozzleDirY: -1,
    nozzleDirZ: 0,
    liveAngleDeg: effectiveAngle,
    liveYawDeg: effectiveYaw,
    simTime: 0,
  });

  const depositionRef = useRef({
    grid: new Float32Array(HEATMAP_RES * HEATMAP_RES),
    totalMass: 0,
    targetMass: 0,
    offTargetMass: 0,
    dirty: true,
  });

  useEffect(() => {
    depositionRef.current.grid.fill(0);
    depositionRef.current.totalMass = 0;
    depositionRef.current.targetMass = 0;
    depositionRef.current.offTargetMass = 0;
    depositionRef.current.dirty = true;
  }, [resetToken]);

  const cropSpec = CROP_CATALOG[params.crop_type] || CROP_CATALOG.paddy;
  const canopyHeight = cropSpec.canopy_height_m[params.growth_stage] || 0.85;

  const setCam = (key) => {
    setPreset(key);
    setPresetSeq((n) => n + 1);
  };

  return (
    <div className="panel viewport-panel">
      <div className="viewport-toolbar">
        <div className="panel-title">3D Field & Spray Drift Viewport</div>
        <div className="cam-btn-group">
          {[
            ['perspective', 'Perspective'],
            ['top', 'Top-Down'],
            ['side', 'Side'],
            ['nozzle', 'Nozzle Close-Up'],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`cam-btn ${preset === key ? 'active' : ''}`}
              onClick={() => setCam(key)}
            >
              {label}
            </button>
          ))}
          <button type="button" className="cam-btn" onClick={() => setCam('perspective')}>
            Reset Cam
          </button>
        </div>
      </div>

      <div className="viewport-canvas-wrap">
        <SceneErrorBoundary>
          <Canvas
            shadows="percentage"
            dpr={[1, 2]}
            camera={{ position: [17, 12.5, 21], fov: 44, near: 0.1, far: 250 }}
          >
            <color attach="background" args={['#cfe6f9']} />
            <fog attach="fog" args={['#d8ebf8', 42, 110]} />

            {/* Bright daytime outdoor lighting */}
            <hemisphereLight args={['#eaf4ff', '#6c7a5f', 1.15]} />
            <directionalLight
              position={[22, 30, 16]}
              intensity={1.75}
              castShadow
              shadow-mapSize-width={2048}
              shadow-mapSize-height={2048}
              shadow-camera-left={-22}
              shadow-camera-right={22}
              shadow-camera-top={22}
              shadow-camera-bottom={-22}
              shadow-camera-near={5}
              shadow-camera-far={85}
              shadow-bias={-0.0004}
            />
            <directionalLight position={[-18, 12, -16]} intensity={0.45} color="#bfdbfe" />

            <CameraController
              preset={preset}
              presetSeq={presetSeq}
              droneStateRef={droneStateRef}
              controlsRef={controlsRef}
            />
            <OrbitControls
              ref={controlsRef}
              enableDamping
              dampingFactor={0.08}
              maxPolarAngle={Math.PI * 0.485}
              minDistance={2.2}
              maxDistance={60}
            />

            <FlightRunner
              droneStateRef={droneStateRef}
              droneHeight={params.drone_height}
              droneSpeed={params.drone_speed}
              simSpeed={params.sim_speed}
              isPaused={isPaused}
              resetToken={resetToken}
            />

            <CropField
              cropType={params.crop_type}
              growthStage={params.growth_stage}
              windSpeed={params.wind_speed}
              windDirection={params.wind_direction}
              droneHeight={params.drone_height}
              showGrid={showGrid}
              isPaused={isPaused}
              activeRunId={activeRunId}
              activeFieldGrid={activeFieldGrid}
            />

            <WindIndicator
              windSpeed={params.wind_speed}
              windDirection={params.wind_direction}
              isPaused={isPaused}
            />

            <DepositionHeatmap depositionRef={depositionRef} visible={showHeatmap} />

            <Drone
              droneStateRef={droneStateRef}
              targetAngleDeg={effectiveAngle}
              targetYawDeg={effectiveYaw}
              sprayPressureBar={effectivePressure}
              coneAngleDeg={coneAngleDeg}
              droneHeight={params.drone_height}
              windSpeed={params.wind_speed}
              windDirection={params.wind_direction}
              humidity={params.humidity}
              nozzleType={params.nozzle_type}
              canopyHeight={canopyHeight}
              autoCompensate={autoCompensate}
              autoCellAware={autoCellAware}
              activeFieldGrid={activeFieldGrid}
              cellControlPlan={cellControlPlan}
              isSpraying={isSpraying}
              isPaused={isPaused}
              safetyStatus={safetyStatus}
              showCone={showCone}
              showNozzleLabel={showNozzleLabel}
              mode={mode}
            />

            <SprayParticles
              droneStateRef={droneStateRef}
              depositionRef={depositionRef}
              resetToken={resetToken}
              isSpraying={isSpraying}
              isPaused={isPaused}
              safetyStatus={safetyStatus}
              mode={mode}
              windSpeed={params.wind_speed}
              windDirection={params.wind_direction}
              droneHeight={params.drone_height}
              humidity={params.humidity}
              nozzleType={params.nozzle_type}
              sprayAngleDeg={effectiveAngle}
              sprayYawDeg={effectiveYaw}
              sprayPressureBar={effectivePressure}
              particleCount={params.particle_count}
              simSpeed={params.sim_speed}
              canopyHeight={canopyHeight}
              onTelemetry={onTelemetry}
            />
          </Canvas>
        </SceneErrorBoundary>

        {/* Subtle Top-Left Live HUD */}
        <div className="hud-overlay-tl">
          <div>
            <strong>Mode:</strong>{' '}
            <span className="mono">{mode === 'conventional' ? 'Conventional (0°)' : 'AgriDrift AI'}</span>
          </div>
          <div>
            <strong>Droplets:</strong>{' '}
            <span className="mono">{liveTelemetry?.activeCount || 0} active · {liveTelemetry?.released || 0} sent</span>
          </div>
          <div>
            <strong>On-Target:</strong>{' '}
            <span className="mono">{(liveTelemetry?.onTargetPct || 0).toFixed(1)}%</span> ·{' '}
            <strong>Drift:</strong>{' '}
            <span className="mono">{(liveTelemetry?.driftPct || 0).toFixed(1)}%</span>
          </div>
        </div>

        {/* Bottom-Right Heatmap Color Legend */}
        <div className="hud-overlay-br">
          <div style={{ fontWeight: 700, fontSize: 10 }}>Ground Deposition (Simulated Mass)</div>
          <div className="legend-bar" />
          <div className="legend-labels">
            <span>Low</span>
            <span>Optimal</span>
            <span>High</span>
          </div>
          <div style={{ marginTop: 3, fontSize: 9.5, color: '#52635a' }}>
            Target plot: 20×20 m · Domain: 36×36 m
          </div>
        </div>
      </div>
    </div>
  );
}
