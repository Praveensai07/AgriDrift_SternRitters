import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  Wifi,
  WifiOff,
  Droplets,
  Gauge,
  Navigation,
  Cpu,
  Info,
  CheckCircle2,
} from 'lucide-react';
import Controls from './Controls.jsx';
import DroneScene from './DroneScene.jsx';
import ComparisonCharts from './ComparisonCharts.jsx';
import { api } from '../services/api.js';
import {
  getNozzleSpec,
  CROP_CATALOG,
  computeClientFallbackPrediction,
  computeCompensatedNozzleAim,
  validateClientSafety,
  runClientComparisonFallback,
  effectiveConeAngleDeg,
  nozzleFlowRateLpm,
  estimateVmdUm,
} from '../utils/sprayPhysics.js';

const DEFAULT_PARAMS = {
  wind_speed: 4.0,
  wind_direction: 90.0,
  drone_height: 3.0,
  drone_speed: 3.5,
  humidity: 55.0,
  nozzle_type: 'flat_fan_11002',
  crop_type: 'paddy',
  growth_stage: 'flowering',
  particle_count: 1800,
  sim_speed: 1.0,
  safetyWindWarn: 5.0,
  safetyWindCutoff: 8.0,
  safetyMaxHeight: 8.0,
};

const LOW_DRIFT_NOZZLE_ID = 'air_induction_11003';

function nozzleForWind(preferredNozzleId, windSpeedMs) {
  const preferred = getNozzleSpec(preferredNozzleId);
  if (windSpeedMs <= preferred.recommended_wind_max_ms) return preferred.id;
  return LOW_DRIFT_NOZZLE_ID;
}

export default function Dashboard({ activeRunId = null, sprayPlan = null, weedResult = null }) {
  const [params, setParams] = useState(DEFAULT_PARAMS);
  const [mode, setMode] = useState('agridrift_ai'); // 'agridrift_ai' | 'conventional'
  const [autoPredict, setAutoPredict] = useState(true);
  const [autoCellAware, setAutoCellAware] = useState(true);
  const [autoNozzle, setAutoNozzle] = useState(true);
  const [manualOverride, setManualOverride] = useState(false);
  const [manualAngle, setManualAngle] = useState(18.0);
  const [manualPressure, setManualPressure] = useState(2.5);

  const [isSpraying, setIsSpraying] = useState(true);
  const [isPaused, setIsPaused] = useState(false);
  const [emergencyLatched, setEmergencyLatched] = useState(false);
  const [resetToken, setResetToken] = useState(0);

  // Layer toggles
  const [showGrid, setShowGrid] = useState(true);
  const [showCone, setShowCone] = useState(true);
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [showNozzleLabel, setShowNozzleLabel] = useState(true);

  // Backend & ML state
  const [backendOnline, setBackendOnline] = useState(false);
  const [modelInfo, setModelInfo] = useState(null);
  const [prediction, setPrediction] = useState(() => computeClientFallbackPrediction(DEFAULT_PARAMS));
  const [isPredicting, setIsPredicting] = useState(false);
  const [apiError, setApiError] = useState(null);

  // Live 3D telemetry & comparison results
  const [liveTelemetry, setLiveTelemetry] = useState(null);
  const [comparisonData, setComparisonData] = useState(null);
  const [isComparing, setIsComparing] = useState(false);
  const [cellControlPlan, setCellControlPlan] = useState(null);

  const debounceRef = useRef(null);
  const preferredNozzleRef = useRef(DEFAULT_PARAMS.nozzle_type);

  // Fetch Python-computed per-cell spray & wind-compensation lookup table
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await api.getCellControlPlan({
          run_id: activeRunId || null,
          wind_speed: params.wind_speed,
          wind_direction: params.wind_direction,
          drone_height: params.drone_height,
          drone_speed: params.drone_speed,
          humidity: params.humidity,
          nozzle_type: params.nozzle_type,
          crop_type: params.crop_type,
          growth_stage: params.growth_stage,
          baseline_pressure: prediction?.spray_pressure ?? null,
        });
        if (!cancelled && res && Array.isArray(res.cells)) {
          const cellsMap = new Map();
          for (const c of res.cells) {
            cellsMap.set(`${c.row}_${c.col}`, c);
          }
          setCellControlPlan({ ...res, cellsMap });
        }
      } catch {
        if (!cancelled) setCellControlPlan(null);
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    activeRunId,
    sprayPlan,
    params.wind_speed,
    params.wind_direction,
    params.drone_height,
    params.drone_speed,
    params.humidity,
    params.nozzle_type,
    params.crop_type,
    params.growth_stage,
    prediction?.spray_pressure,
  ]);

  // Probe backend health & model metadata on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await api.health();
        const info = await api.getModelInfo();
        if (!cancelled) {
          setBackendOnline(true);
          setModelInfo(info);
          setApiError(null);
        }
      } catch {
        if (!cancelled) {
          setBackendOnline(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Core prediction call (FastAPI /predict or transparent client fallback)
  const runPredict = useCallback(
    async (nextParams = params) => {
      setIsPredicting(true);
      setApiError(null);
      try {
        // Push safety config first when online so backend validates with active slider thresholds
        if (backendOnline) {
          await api.updateConfig({
            wind_speed: nextParams.wind_speed,
            wind_direction: nextParams.wind_direction,
            drone_height: nextParams.drone_height,
            drone_speed: nextParams.drone_speed,
            humidity: nextParams.humidity,
            nozzle_type: nextParams.nozzle_type,
            crop_type: nextParams.crop_type,
            growth_stage: nextParams.growth_stage,
            mode,
            particle_count: nextParams.particle_count,
            sim_speed: nextParams.sim_speed,
            safety_config: {
              wind_warning_ms: nextParams.safetyWindWarn,
              wind_cutoff_ms: Math.min(
                nextParams.safetyWindCutoff,
                getNozzleSpec(nextParams.nozzle_type).recommended_wind_max_ms
              ),
              max_drone_height_m: nextParams.safetyMaxHeight,
            },
          });
          const res = await api.predict({
            wind_speed: nextParams.wind_speed,
            wind_direction: nextParams.wind_direction,
            drone_height: nextParams.drone_height,
            drone_speed: nextParams.drone_speed,
            humidity: nextParams.humidity,
            nozzle_type: nextParams.nozzle_type,
            crop_type: nextParams.crop_type,
            growth_stage: nextParams.growth_stage,
          });
          setPrediction(res);
          setBackendOnline(true);
          if (res.status === 'STOPPED' && (mode !== 'agridrift_ai' || manualOverride)) setIsSpraying(false);
        } else {
          const fallback = computeClientFallbackPrediction(nextParams);
          setPrediction(fallback);
          if (fallback.status === 'STOPPED' && (mode !== 'agridrift_ai' || manualOverride)) setIsSpraying(false);
        }
      } catch (err) {
        setBackendOnline(false);
        setApiError(`Backend unreachable (${err.message}); using client DEMO fallback.`);
        const fallback = computeClientFallbackPrediction(nextParams);
        setPrediction(fallback);
        if (fallback.status === 'STOPPED' && (mode !== 'agridrift_ai' || manualOverride)) setIsSpraying(false);
      } finally {
        setIsPredicting(false);
      }
    },
    [backendOnline, mode, params]
  );

  // Trigger initial prediction once health check completes
  useEffect(() => {
    runPredict(params);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backendOnline]);

  // Debounced auto-predict on parameter changes
  const handleParamChange = (key, value) => {
    setParams((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'nozzle_type') preferredNozzleRef.current = value;
      if (autoNozzle) {
        next.nozzle_type = nozzleForWind(preferredNozzleRef.current, next.wind_speed);
      }
      if (autoPredict && !manualOverride && mode === 'agridrift_ai') {
        clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(() => {
          runPredict(next);
        }, 200);
      }
      return next;
    });
  };

  const handleToggleAutoNozzle = (checked) => {
    setAutoNozzle(checked);
    if (!checked) return;
    const next = {
      ...params,
      nozzle_type: nozzleForWind(preferredNozzleRef.current, params.wind_speed),
    };
    setParams(next);
    if (autoPredict && !manualOverride && mode === 'agridrift_ai') runPredict(next);
  };

  // Compute active nozzle settings based on mode, override, and adaptive wind/humidity compensation
  const nozzle = getNozzleSpec(params.nozzle_type);
  const cropSpec = CROP_CATALOG[params.crop_type] || CROP_CATALOG.paddy;
  const canopyHeight = cropSpec.canopy_height_m[params.growth_stage] || 0.85;
  const autoCompensate = mode === 'agridrift_ai' && !manualOverride;

  let effectiveAngle = prediction.spray_angle;
  let effectiveYaw = prediction.spray_yaw ?? params.wind_direction;
  let effectivePressure = prediction.spray_pressure;

  if (mode === 'conventional') {
    effectiveAngle = 0.0;
    effectiveYaw = 0.0;
    effectivePressure = nozzle.pressure_nominal_bar;
  } else if (manualOverride) {
    effectiveAngle = manualAngle;
    effectiveYaw = params.wind_direction;
    effectivePressure = manualPressure;
  } else {
    // Keep pressure within nozzle rated band & continuously adapt pitch/yaw to ANY wind & humidity
    effectivePressure = Math.max(nozzle.pressure_min_bar, Math.min(nozzle.pressure_max_bar, prediction.spray_pressure));
    const adaptiveAim = computeCompensatedNozzleAim({
      droneX: 0,
      droneY: params.drone_height,
      droneZ: 0,
      droneVx: 0,
      droneVz: params.drone_speed,
      windSpeed: params.wind_speed,
      windDirection: params.wind_direction,
      humidity: params.humidity,
      nozzleType: params.nozzle_type,
      pressureBar: effectivePressure,
      canopyHeight,
      maxTiltDeg: 82.0,
    });
    effectiveAngle = adaptiveAim.angleDeg;
    effectiveYaw = adaptiveAim.yawDeg;
  }

  // Re-evaluate safety live for current effective command
  const baseSafety = emergencyLatched
    ? {
        decision: 'STOP',
        spray_permitted: false,
        status: 'STOPPED',
        warnings: ['Emergency OFF latched by operator. Click "Clear Emergency Stop" to resume.'],
        reasons: ['Emergency OFF latched by operator.'],
        limits_used: prediction?.safety?.limits_used,
      }
    : manualOverride || mode === 'conventional'
    ? validateClientSafety(params, effectiveAngle, effectivePressure)
    : prediction.safety || validateClientSafety(params, effectiveAngle, effectivePressure);

  // In adaptive AgriDrift AI mode, keep spraying active with a WARNING banner under high wind
  // so the gimbal continuously compensates across all wind speeds (Emergency OFF still stops).
  const liveSafety =
    !emergencyLatched && autoCompensate && baseSafety.status === 'STOPPED'
      ? {
          ...baseSafety,
          decision: 'WARNING',
          spray_permitted: true,
          status: 'WARNING',
          warnings: [
            `High-wind adaptive compensation active (${params.wind_speed.toFixed(1)} m/s): nozzle tilted to ${effectiveAngle.toFixed(1)}° to keep spray inside target field.`,
            ...(baseSafety.warnings || []),
          ],
        }
      : baseSafety;

  const safetyStatus = liveSafety.status;
  const coneAngleDeg = effectiveConeAngleDeg(nozzle, Math.max(1, Math.min(6.5, effectivePressure)));
  const activeFlowLpm = nozzleFlowRateLpm(nozzle, Math.max(0.5, effectivePressure));
  const activeVmdUm = estimateVmdUm(nozzle, Math.max(0.5, effectivePressure));

  const handleStartSpray = () => {
    if (emergencyLatched) return;
    if (safetyStatus === 'STOPPED') return;
    setIsSpraying(true);
    setIsPaused(false);
  };

  const handleStopSpray = () => {
    setIsSpraying(false);
  };

  const handleEmergencyOff = () => {
    setEmergencyLatched(true);
    setIsSpraying(false);
  };

  const handleClearEmergency = () => {
    setEmergencyLatched(false);
    runPredict(params);
  };

  const handleReset = async () => {
    setEmergencyLatched(false);
    setManualOverride(false);
    setParams(DEFAULT_PARAMS);
    setMode('agridrift_ai');
    setIsSpraying(true);
    setIsPaused(false);
    setComparisonData(null);
    setLiveTelemetry(null);
    setResetToken((n) => n + 1);
    if (backendOnline) {
      try {
        await api.resetSimulation();
      } catch {
        // local reset already succeeded
      }
    }
    runPredict(DEFAULT_PARAMS);
  };

  const handleModeSwitch = (nextMode) => {
    setMode(nextMode);
    setResetToken((n) => n + 1); // Fresh heatmap so visual comparison is fair & clean!
    setLiveTelemetry(null);
  };

  const handleRunComparison = async () => {
    setIsComparing(true);
    try {
      if (backendOnline) {
        const res = await api.compareModes({
          wind_speed: params.wind_speed,
          wind_direction: params.wind_direction,
          drone_height: params.drone_height,
          drone_speed: params.drone_speed,
          humidity: params.humidity,
          nozzle_type: params.nozzle_type,
          crop_type: params.crop_type,
          growth_stage: params.growth_stage,
          n_particles: 3500,
          seed: 42,
          manual_angle_deg: manualOverride ? manualAngle : null,
          manual_pressure_bar: manualOverride ? manualPressure : null,
        });
        setComparisonData(res);
      } else {
        const aiPred = manualOverride
          ? { spray_angle: manualAngle, spray_yaw: params.wind_direction, spray_pressure: manualPressure }
          : prediction;
        const res = runClientComparisonFallback(
          params,
          aiPred.spray_angle,
          aiPred.spray_yaw ?? params.wind_direction,
          aiPred.spray_pressure,
          2000
        );
        setComparisonData(res);
      }
    } catch {
      const res = runClientComparisonFallback(
        params,
        effectiveAngle,
        effectiveYaw,
        effectivePressure,
        2000
      );
      setComparisonData(res);
    } finally {
      setIsComparing(false);
    }
  };

  const statusPillClass =
    safetyStatus === 'STOPPED'
      ? 'pill pill-status-stopped'
      : safetyStatus === 'WARNING'
      ? 'pill pill-status-warning'
      : 'pill pill-status-active';

  return (
    <div className="app-shell">
      {/* Top Header Bar */}
      <header className="topbar">
        <div className="brand-group">
          <div className="brand-logo">
            <Droplets size={20} />
          </div>
          <div>
            <div className="brand-title">AgriDrift AI</div>
            <div className="brand-sub">
              3D Precision Spray Controller Simulator · DriftGuard Retrofit Concept
            </div>
          </div>
        </div>

        <div className="mode-switch" role="group" aria-label="Spray Mode">
          <button
            type="button"
            className={`mode-btn ${mode === 'conventional' ? 'active-conv' : ''}`}
            onClick={() => handleModeSwitch('conventional')}
          >
            Conventional (0°)
          </button>
          <button
            type="button"
            className={`mode-btn ${mode === 'agridrift_ai' ? 'active' : ''}`}
            onClick={() => handleModeSwitch('agridrift_ai')}
          >
            AgriDrift AI
          </button>
        </div>

        <div className="topbar-badges">
          <span className="pill pill-demo">
            <Cpu size={12} /> {prediction?.model_mode || 'DEMO'} ML MODEL
          </span>
          <span className={backendOnline ? 'pill pill-online' : 'pill pill-offline'}>
            {backendOnline ? <Wifi size={12} /> : <WifiOff size={12} />}
            {backendOnline ? 'FastAPI Online' : 'Offline Fallback'}
          </span>
          <span className={statusPillClass}>
            {safetyStatus === 'STOPPED' ? (
              <ShieldAlert size={12} />
            ) : safetyStatus === 'WARNING' ? (
              <AlertTriangle size={12} />
            ) : (
              <ShieldCheck size={12} />
            )}
            {safetyStatus === 'STOPPED' ? 'FAIL-SAFE STOP' : safetyStatus === 'WARNING' ? 'CAUTION' : 'SAFE / READY'}
          </span>
        </div>
      </header>

      {/* Global Safety / Alert Banner */}
      {safetyStatus !== 'ACTIVE' && (
        <div className={`safety-banner ${safetyStatus === 'STOPPED' ? 'stopped' : 'warning'}`}>
          <div className="safety-banner-left">
            {safetyStatus === 'STOPPED' ? <ShieldAlert size={16} /> : <AlertTriangle size={16} />}
            <span>
              <strong>{safetyStatus === 'STOPPED' ? 'Spray Cutoff Active:' : 'Safety Warning:'}</strong>{' '}
              {(liveSafety.warnings && liveSafety.warnings[0]) || 'Operating condition outside advisory limits.'}
            </span>
          </div>
          {emergencyLatched ? (
            <button type="button" className="btn btn-xs" onClick={handleClearEmergency}>
              Clear Emergency Stop
            </button>
          ) : safetyStatus === 'STOPPED' && params.wind_speed > params.safetyWindCutoff ? (
            <button
              type="button"
              className="btn btn-xs"
              onClick={() => handleParamChange('wind_speed', Math.max(0, params.safetyWindWarn - 0.5))}
            >
              Lower Wind to Safe Test Value
            </button>
          ) : null}
        </div>
      )}

      {/* Main 3-Column Workspace */}
      <main className="workspace-grid">
        {/* LEFT PANEL: Controls */}
        <Controls
          params={params}
          onChangeParam={handleParamChange}
          onPredict={() => runPredict(params)}
          onStartSpray={handleStartSpray}
          onStopSpray={handleStopSpray}
          onEmergencyOff={handleEmergencyOff}
          onTogglePause={() => setIsPaused((p) => !p)}
          onReset={handleReset}
          isSpraying={isSpraying}
          isPaused={isPaused}
          isPredicting={isPredicting}
          manualOverride={manualOverride}
          onToggleManual={setManualOverride}
          manualAngle={manualAngle}
          manualPressure={manualPressure}
          onChangeManualAngle={setManualAngle}
          onChangeManualPressure={setManualPressure}
          autoPredict={autoPredict}
          onToggleAutoPredict={setAutoPredict}
          autoCellAware={autoCellAware}
          onToggleAutoCellAware={setAutoCellAware}
          autoNozzle={autoNozzle}
          onToggleAutoNozzle={handleToggleAutoNozzle}
          showGrid={showGrid}
          onToggleGrid={setShowGrid}
          showCone={showCone}
          onToggleCone={setShowCone}
          showHeatmap={showHeatmap}
          onToggleHeatmap={setShowHeatmap}
          showNozzleLabel={showNozzleLabel}
          onToggleNozzleLabel={setShowNozzleLabel}
          safetyStatus={safetyStatus}
        />

        {/* CENTRE PANEL: 3D Field Scene */}
        <DroneScene
          params={params}
          effectiveAngle={effectiveAngle}
          effectiveYaw={effectiveYaw}
          effectivePressure={effectivePressure}
          coneAngleDeg={coneAngleDeg}
          autoCompensate={autoCompensate}
          autoCellAware={autoCellAware}
          isSpraying={isSpraying && safetyStatus !== 'STOPPED'}
          isPaused={isPaused}
          safetyStatus={safetyStatus}
          mode={mode}
          resetToken={resetToken}
          showGrid={showGrid}
          showCone={showCone}
          showHeatmap={showHeatmap}
          showNozzleLabel={showNozzleLabel}
          liveTelemetry={liveTelemetry}
          onTelemetry={setLiveTelemetry}
          activeRunId={activeRunId}
          sprayPlan={sprayPlan}
          weedResult={weedResult}
          cellControlPlan={cellControlPlan}
        />

        {/* RIGHT PANEL: Telemetry, Predictions & Safety Validation */}
        <div className="panel right-panel-wrap">
          <div className="panel-header">
            <div className="panel-title">
              <Gauge size={14} /> Output Telemetry & Safety
            </div>
          </div>

          <div className="panel-body side-scroll">
            {/* Hero Outputs (live cell-aware & wind-compensated when active) */}
            {(() => {
              const useLive = autoCellAware && autoCompensate && liveTelemetry?.livePressureBar != null;
              const dispPitch = useLive ? liveTelemetry.liveAngleDeg : effectiveAngle;
              const dispPressure = useLive ? liveTelemetry.livePressureBar : effectivePressure;
              const dispYaw = useLive ? liveTelemetry.liveYawDeg : effectiveYaw;
              const dispBasePitch = useLive ? liveTelemetry.liveBasePitchDeg : 0;
              const dispWindComp = useLive ? liveTelemetry.liveWindCompPitchDeg : 0;
              const dispMeters = useLive ? liveTelemetry.liveDisplacementM : 0;
              const dispWindFactor = useLive ? liveTelemetry.liveWindFactor : 1.0 + 0.08 * params.wind_speed;
              const cell = liveTelemetry?.liveCell;
              const fieldSourceLabel = sprayPlan?.cells?.length
                ? 'Model 2 (spray_plan.json)'
                : weedResult?.density_grid?.cells?.length
                ? 'Model 1 (results.json)'
                : 'Synthetic Baseline';
              const cellColor =
                cell?.type === 'Weed' ? '#c2410c' : cell?.type === 'Dense' ? '#0e7490' : '#15803d';

              return (
                <>
                  <div className="metric-hero-grid">
                    <div className="metric-card highlight">
                      <div className="metric-label">Spray Pitch</div>
                      <div className="metric-value">
                        {dispPitch.toFixed(1)}
                        <span className="metric-unit">°</span>
                      </div>
                      <div className="control-hint">
                        {useLive
                          ? `Base ${dispBasePitch.toFixed(1)}° + Wind ${dispWindComp.toFixed(1)}°`
                          : mode === 'conventional'
                          ? 'Fixed vertical'
                          : manualOverride
                          ? 'Manual override'
                          : 'Into-wind tilt'}
                      </div>
                    </div>
                    <div className="metric-card highlight">
                      <div className="metric-label">Spray Pressure</div>
                      <div className="metric-value">
                        {dispPressure.toFixed(2)}
                        <span className="metric-unit">bar</span>
                      </div>
                      <div className="control-hint">
                        Band: {nozzle.pressure_min_bar}–{nozzle.pressure_max_bar} bar
                      </div>
                    </div>
                  </div>

                  <div className="metric-hero-grid">
                    <div className="metric-card">
                      <div className="metric-label">Gimbal Yaw</div>
                      <div className="metric-value sm">
                        {dispYaw.toFixed(0)}°
                        <span className="metric-unit">cw N</span>
                      </div>
                    </div>
                    <div className="metric-card">
                      <div className="metric-label">Traj. Disp.</div>
                      <div className="metric-value sm">
                        {dispMeters.toFixed(2)}
                        <span className="metric-unit">m · ×{dispWindFactor.toFixed(2)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="metric-hero-grid">
                    <div className="metric-card">
                      <div className="metric-label">Active Cell</div>
                      <div className="metric-value sm" style={{ color: cellColor }}>
                        {cell ? `R${cell.row}C${cell.col} · ${cell.type}` : '—'}
                      </div>
                      <div className="control-hint">
                        {cell ? cell.sprayMode : 'Awaiting pass'}
                      </div>
                    </div>
                    <div className="metric-card">
                      <div className="metric-label">Flow / VMD</div>
                      <div className="metric-value sm">
                        {activeFlowLpm.toFixed(2)}
                        <span className="metric-unit">L/m · {Math.round(activeVmdUm)}µm</span>
                      </div>
                    </div>
                  </div>

                  <div className="kv-list" style={{ marginBottom: 6 }}>
                    <div className="kv-row">
                      <span className="kv-key">Field Data Source</span>
                      <span className="kv-val" style={{ fontSize: 10 }}>
                        {fieldSourceLabel}
                      </span>
                    </div>
                    <div className="kv-row">
                      <span className="kv-key">Control Engine</span>
                      <span className="kv-val" style={{ fontSize: 10 }}>
                        {cellControlPlan ? 'Python (/api/cell-control-plan)' : 'Offline JS Fallback'}
                      </span>
                    </div>
                  </div>
                </>
              );
            })()}

            {/* Live Environment & Status Readouts */}
            <div className="kv-list">
              <div className="kv-row">
                <span className="kv-key">Spray Valve State</span>
                <span className="kv-val" style={{ color: isSpraying && safetyStatus !== 'STOPPED' ? '#15803d' : '#b91c1c' }}>
                  {safetyStatus === 'STOPPED' ? 'CUTOFF (STOP)' : isSpraying ? 'SPRAYING' : 'PAUSED / OFF'}
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-key">Wind Vector</span>
                <span className="kv-val">
                  {params.wind_speed.toFixed(1)} m/s from {Math.round(params.wind_direction)}°
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-key">Active Nozzle</span>
                <span className="kv-val" style={{ fontSize: 10 }}>
                  {nozzle.name}
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-key">Altitude / Speed</span>
                <span className="kv-val">
                  {params.drone_height.toFixed(1)} m · {params.drone_speed.toFixed(1)} m/s
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-key">Humidity</span>
                <span className="kv-val">{Math.round(params.humidity)}% RH</span>
              </div>
              <div className="kv-row">
                <span className="kv-key">Engine Source</span>
                <span className="kv-val" style={{ fontSize: 10 }}>
                  {mode === 'conventional'
                    ? 'FIXED_BASELINE'
                    : manualOverride
                    ? 'MANUAL_OVERRIDE'
                    : prediction?.prediction_engine || 'DEMO'}
                </span>
              </div>
              {prediction?.uncertainty?.angle_std_deg != null && mode === 'agridrift_ai' && !manualOverride && (
                <div className="kv-row">
                  <span className="kv-key">RF Ensemble Spread</span>
                  <span className="kv-val">
                    ±{prediction.uncertainty.angle_std_deg.toFixed(2)}° / ±{prediction.uncertainty.pressure_std_bar?.toFixed(2)} bar
                  </span>
                </div>
              )}
            </div>

            {/* Safety Validation Status Box */}
            <div>
              <div className="control-label" style={{ marginBottom: 5 }}>
                <Navigation size={12} /> Safety Validation Module
              </div>
              {safetyStatus === 'ACTIVE' ? (
                <div className="ok-box">
                  <CheckCircle2 size={15} />
                  <span>All configured bounds satisfied. Spray permitted in simulation.</span>
                </div>
              ) : (
                <div className={`warning-box ${safetyStatus === 'STOPPED' ? 'danger' : ''}`}>
                  {(liveSafety.warnings || []).map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}
            </div>

            {apiError && (
              <div className="warning-box">
                <div>{apiError}</div>
              </div>
            )}

            {/* Honest Simulation / Data Provenance Disclaimer */}
            <div className="disclaimer-box">
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700, marginBottom: 3 }}>
                <Info size={12} /> Simulation Prototype Notice
              </div>
              ML predictions run in <strong>{prediction?.model_mode || 'DEMO'}</strong> mode on synthetic
              physics-heuristic data. Droplet trajectories, CV%, drift%, and consumption are{' '}
              <strong>simulated estimates</strong> — NOT validated real-world field measurements.
              No real drone hardware is actuated.
            </div>
          </div>
        </div>
      </main>

      {/* Bottom Analytics & Comparison Section */}
      <section className="bottom-section">
        <ComparisonCharts
          liveTelemetry={liveTelemetry}
          comparisonData={comparisonData}
          isComparing={isComparing}
          onRunComparison={handleRunComparison}
          modelInfo={modelInfo}
          safetyLimits={liveSafety?.limits_used || prediction?.safety?.limits_used}
          backendOnline={backendOnline}
        />
      </section>
    </div>
  );
}
