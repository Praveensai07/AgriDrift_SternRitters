import React, { useState } from 'react';
import {
  Wind,
  Compass,
  Sliders,
  Play,
  Pause,
  Square,
  RotateCcw,
  AlertOctagon,
  ChevronDown,
  ChevronUp,
  RefreshCw,
} from 'lucide-react';
import {
  NOZZLE_CATALOG,
  CROP_CATALOG,
  GROWTH_STAGES,
  getNozzleSpec,
} from '../utils/sprayPhysics.js';

function CompassDial({ value, onChange }) {
  const handleClick = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = e.clientX - cx;
    const dy = e.clientY - cy;
    // Clockwise from North (top = 0, right = 90, bottom = 180, left = 270)
    let deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
    if (deg < 0) deg += 360;
    onChange(Math.round(deg));
  };

  const rad = ((value - 90) * Math.PI) / 180;
  const x2 = 28 + Math.cos(rad) * 18;
  const y2 = 28 + Math.sin(rad) * 18;

  return (
    <svg
      className="compass-dial"
      viewBox="0 0 56 56"
      onClick={handleClick}
      title="Click compass to set wind origin bearing (FROM direction)"
    >
      <circle cx="28" cy="28" r="26" fill="#f7faf7" stroke="#b8c8ba" strokeWidth="1.5" />
      <text x="28" y="9" fontSize="8" fontWeight="700" textAnchor="middle" fill="#dc2626">N</text>
      <text x="49" y="31" fontSize="7.5" fontWeight="600" textAnchor="middle" fill="#475569">E</text>
      <text x="28" y="52" fontSize="7.5" fontWeight="600" textAnchor="middle" fill="#475569">S</text>
      <text x="7" y="31" fontSize="7.5" fontWeight="600" textAnchor="middle" fill="#475569">W</text>
      <line x1="28" y1="28" x2={x2} y2={y2} stroke="#0284c7" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx={x2} cy={y2} r="3" fill="#0284c7" />
      <circle cx="28" cy="28" r="2.6" fill="#0f172a" />
    </svg>
  );
}

export default function Controls({
  params,
  onChangeParam,
  onPredict,
  onStartSpray,
  onStopSpray,
  onEmergencyOff,
  onTogglePause,
  onReset,
  isSpraying,
  isPaused,
  isPredicting,
  manualOverride,
  onToggleManual,
  manualAngle,
  manualPressure,
  onChangeManualAngle,
  onChangeManualPressure,
  autoPredict,
  onToggleAutoPredict,
  autoCellAware = true,
  onToggleAutoCellAware,
  autoNozzle,
  onToggleAutoNozzle,
  showGrid,
  onToggleGrid,
  showCone,
  onToggleCone,
  showHeatmap,
  onToggleHeatmap,
  showNozzleLabel,
  onToggleNozzleLabel,
  safetyStatus,
}) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showLayers, setShowLayers] = useState(false);
  const nozzle = getNozzleSpec(params.nozzle_type);

  const windBadgeClass =
    params.wind_speed > params.safetyWindCutoff
      ? 'control-value danger'
      : params.wind_speed > Math.min(params.safetyWindWarn, nozzle.recommended_wind_max_ms)
      ? 'control-value warn'
      : 'control-value';

  return (
    <div className="panel">
      <div className="panel-header">
        <div className="panel-title">
          <Sliders size={14} /> Controls & Inputs
        </div>
        <span className="pill" style={{ fontSize: 10, padding: '2px 7px' }}>
          {params.nozzle_type.split('_')[0].toUpperCase()}
        </span>
      </div>

      <div className="panel-body side-scroll">
        {/* Wind Speed */}
        <div className="control-group">
          <div className="control-label-row">
            <label className="control-label" htmlFor="wind-speed">
              <Wind size={13} /> Wind Speed
            </label>
            <span className={windBadgeClass}>{params.wind_speed.toFixed(1)} m/s</span>
          </div>
          <input
            id="wind-speed"
            type="range"
            min="0"
            max="15"
            step="0.1"
            value={params.wind_speed}
            onChange={(e) => onChangeParam('wind_speed', parseFloat(e.target.value))}
          />
          <div className="control-hint">
            Caution: {Math.min(params.safetyWindWarn, nozzle.recommended_wind_max_ms).toFixed(1)} m/s · Fail-safe stop: {Math.min(params.safetyWindCutoff, nozzle.recommended_wind_max_ms).toFixed(1)} m/s
          </div>
        </div>

        {/* Wind Direction */}
        <div className="control-group">
          <div className="control-label-row">
            <label className="control-label" htmlFor="wind-dir">
              <Compass size={13} /> Wind Origin Bearing
            </label>
            <span className="control-value">{Math.round(params.wind_direction)}°</span>
          </div>
          <div className="compass-row">
            <CompassDial
              value={params.wind_direction}
              onChange={(deg) => onChangeParam('wind_direction', deg)}
            />
            <div style={{ flex: 1 }}>
              <input
                id="wind-dir"
                type="range"
                min="0"
                max="360"
                step="1"
                value={params.wind_direction}
                onChange={(e) => onChangeParam('wind_direction', parseFloat(e.target.value))}
              />
              <div className="control-hint">
                FROM bearing (90° = E→W crosswind shows strongest drift).
              </div>
            </div>
          </div>
        </div>

        {/* Drone Height */}
        <div className="control-group">
          <div className="control-label-row">
            <label className="control-label" htmlFor="drone-height">Drone Height</label>
            <span className="control-value">{params.drone_height.toFixed(1)} m</span>
          </div>
          <input
            id="drone-height"
            type="range"
            min="1"
            max="10"
            step="0.1"
            value={params.drone_height}
            onChange={(e) => onChangeParam('drone_height', parseFloat(e.target.value))}
          />
        </div>

        {/* Drone Speed */}
        <div className="control-group">
          <div className="control-label-row">
            <label className="control-label" htmlFor="drone-speed">Drone Speed</label>
            <span className="control-value">{params.drone_speed.toFixed(1)} m/s</span>
          </div>
          <input
            id="drone-speed"
            type="range"
            min="0.5"
            max="8"
            step="0.1"
            value={params.drone_speed}
            onChange={(e) => onChangeParam('drone_speed', parseFloat(e.target.value))}
          />
        </div>

        {/* Humidity */}
        <div className="control-group">
          <div className="control-label-row">
            <label className="control-label" htmlFor="humidity">Relative Humidity</label>
            <span className="control-value">{Math.round(params.humidity)}%</span>
          </div>
          <input
            id="humidity"
            type="range"
            min="20"
            max="95"
            step="1"
            value={params.humidity}
            onChange={(e) => onChangeParam('humidity', parseFloat(e.target.value))}
          />
          <div className="control-hint">Drives D²-law evaporation in particle simulation (not pressure).</div>
        </div>

        {/* Auto Predict & Predict Button */}
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={autoPredict}
            onChange={(e) => onToggleAutoPredict(e.target.checked)}
          />
          <span>Auto-predict settings when sliders change</span>
        </label>

        <button
          type="button"
          className="btn btn-teal btn-full"
          onClick={onPredict}
          disabled={isPredicting}
        >
          <RefreshCw size={13} />
          {isPredicting ? 'Predicting…' : 'Predict Spray Settings (ML)'}
        </button>

        {/* Action Buttons */}
        <div className="btn-grid">
          <button
            type="button"
            className="btn btn-primary"
            onClick={onStartSpray}
            disabled={safetyStatus === 'STOPPED' && isSpraying}
          >
            <Play size={13} /> Start Spray
          </button>
          <button type="button" className="btn" onClick={onStopSpray}>
            <Square size={13} /> Stop Spray
          </button>
          <button type="button" className="btn" onClick={onTogglePause}>
            {isPaused ? <Play size={13} /> : <Pause size={13} />}
            {isPaused ? 'Resume Sim' : 'Pause Sim'}
          </button>
          <button type="button" className="btn" onClick={onReset}>
            <RotateCcw size={13} /> Reset Sim
          </button>
        </div>

        <button type="button" className="btn btn-danger btn-full" onClick={onEmergencyOff}>
          <AlertOctagon size={14} /> EMERGENCY OFF
        </button>

        {/* Auto Cell-Aware Spray + Wind Compensation */}
        <div style={{ borderTop: '1px solid var(--border)', paddingTop: 8 }}>
          <label className="checkbox-row" style={{ fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={autoCellAware}
              onChange={(e) => onToggleAutoCellAware && onToggleAutoCellAware(e.target.checked)}
            />
            <span>Auto Cell-Aware Spray + Wind Compensation</span>
          </label>
          <div className="control-hint" style={{ marginTop: 2, marginLeft: 20 }}>
            Adapts pressure &amp; pitch per cell (Weed: low_spray · Normal: normal_spray · Dense: high_spray) and counters wind drift live.
          </div>
        </div>

        {/* Manual Override */}
        <div style={{ borderTop: '1px solid var(--border)', paddingTop: 8 }}>
          <label className="checkbox-row" style={{ fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={manualOverride}
              onChange={(e) => onToggleManual(e.target.checked)}
            />
            <span>Manual Angle / Pressure Override</span>
          </label>
          {manualOverride && (
            <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 7 }}>
              <div className="control-group">
                <div className="control-label-row">
                  <span className="control-label">Manual Pitch Angle</span>
                  <span className="control-value">{manualAngle.toFixed(1)}°</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max={nozzle.max_gimbal_angle_deg}
                  step="0.5"
                  value={manualAngle}
                  onChange={(e) => onChangeManualAngle(parseFloat(e.target.value))}
                />
              </div>
              <div className="control-group">
                <div className="control-label-row">
                  <span className="control-label">Manual Pressure</span>
                  <span className="control-value">{manualPressure.toFixed(2)} bar</span>
                </div>
                <input
                  type="range"
                  min="1.0"
                  max="6.5"
                  step="0.05"
                  value={manualPressure}
                  onChange={(e) => onChangeManualPressure(parseFloat(e.target.value))}
                />
                <div className="control-hint">
                  Nozzle rated: {nozzle.pressure_min_bar}–{nozzle.pressure_max_bar} bar (exceeding triggers fail-safe!).
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Advanced Parameters Accordion */}
        <div>
          <button
            type="button"
            className="accordion-toggle"
            onClick={() => setShowAdvanced((v) => !v)}
          >
            <span>Advanced Nozzle, Crop & Safety Limits</span>
            {showAdvanced ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          {showAdvanced && (
            <div className="accordion-body">
              <div className="control-group">
                <label className="control-label" htmlFor="nozzle-type">Nozzle Type (Illustrative)</label>
                <select
                  id="nozzle-type"
                  value={params.nozzle_type}
                  onChange={(e) => onChangeParam('nozzle_type', e.target.value)}
                >
                  {Object.values(NOZZLE_CATALOG).map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.name}
                    </option>
                  ))}
                </select>
                <div className="control-hint">
                  {nozzle.pressure_min_bar}–{nozzle.pressure_max_bar} bar · VMD ~{nozzle.vmd_ref_um} µm @ {nozzle.pressure_nominal_bar} bar
                </div>
                <label className="checkbox-row" style={{ marginTop: 7 }}>
                  <input
                    type="checkbox"
                    checked={autoNozzle}
                    onChange={(e) => onToggleAutoNozzle(e.target.checked)}
                  />
                  <span>Auto-select low-drift nozzle when wind exceeds current nozzle limit</span>
                </label>
                <div className="control-hint">
                  Recommended wind limit: {nozzle.recommended_wind_max_ms.toFixed(1)} m/s.
                  {autoNozzle ? ' Current nozzle may switch to Air Induction 11003 and restore your preferred nozzle when wind drops.' : ' Manual nozzle selection is active.'}
                </div>
              </div>

              <div className="control-group">
                <label className="control-label" htmlFor="crop-type">Crop Type</label>
                <select
                  id="crop-type"
                  value={params.crop_type}
                  onChange={(e) => onChangeParam('crop_type', e.target.value)}
                >
                  {Object.values(CROP_CATALOG).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="control-group">
                <label className="control-label" htmlFor="growth-stage">Growth Stage</label>
                <select
                  id="growth-stage"
                  value={params.growth_stage}
                  onChange={(e) => onChangeParam('growth_stage', e.target.value)}
                >
                  {GROWTH_STAGES.map((gs) => (
                    <option key={gs} value={gs}>
                      {gs.charAt(0).toUpperCase() + gs.slice(1)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="control-group">
                <div className="control-label-row">
                  <label className="control-label" htmlFor="particle-count">Particle Budget</label>
                  <span className="control-value">{params.particle_count}</span>
                </div>
                <input
                  id="particle-count"
                  type="range"
                  min="600"
                  max="4500"
                  step="200"
                  value={params.particle_count}
                  onChange={(e) => onChangeParam('particle_count', parseInt(e.target.value, 10))}
                />
              </div>

              <div className="control-group">
                <div className="control-label-row">
                  <label className="control-label" htmlFor="sim-speed">Simulation Speed</label>
                  <span className="control-value">{params.sim_speed.toFixed(2)}×</span>
                </div>
                <input
                  id="sim-speed"
                  type="range"
                  min="0.25"
                  max="2.5"
                  step="0.25"
                  value={params.sim_speed}
                  onChange={(e) => onChangeParam('sim_speed', parseFloat(e.target.value))}
                />
              </div>

              <div style={{ borderTop: '1px dashed var(--border)', paddingTop: 7 }}>
                <div className="control-hint" style={{ fontWeight: 700, marginBottom: 4 }}>
                  Configurable Safety Thresholds (Sim Only)
                </div>
                <div className="btn-grid">
                  <div>
                    <label className="control-hint" htmlFor="warn-wind">Wind Warn (m/s)</label>
                    <input
                      id="warn-wind"
                      type="number"
                      min="1"
                      max="14"
                      step="0.5"
                      value={params.safetyWindWarn}
                      onChange={(e) => onChangeParam('safetyWindWarn', parseFloat(e.target.value) || 5)}
                    />
                  </div>
                  <div>
                    <label className="control-hint" htmlFor="stop-wind">Wind Cutoff (m/s)</label>
                    <input
                      id="stop-wind"
                      type="number"
                      min="2"
                      max="15"
                      step="0.5"
                      value={params.safetyWindCutoff}
                      onChange={(e) => onChangeParam('safetyWindCutoff', parseFloat(e.target.value) || 8)}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 3D Visual Layer Toggles */}
        <div>
          <button
            type="button"
            className="accordion-toggle"
            onClick={() => setShowLayers((v) => !v)}
          >
            <span>3D Visual Layers</span>
            {showLayers ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          {showLayers && (
            <div className="accordion-body">
              <label className="checkbox-row">
                <input type="checkbox" checked={showHeatmap} onChange={(e) => onToggleHeatmap(e.target.checked)} />
                <span>Ground Deposition Heatmap</span>
              </label>
              <label className="checkbox-row">
                <input type="checkbox" checked={showCone} onChange={(e) => onToggleCone(e.target.checked)} />
                <span>Semi-Transparent Spray Cone</span>
              </label>
              <label className="checkbox-row">
                <input type="checkbox" checked={showGrid} onChange={(e) => onToggleGrid(e.target.checked)} />
                <span>Field Analysis Grid (24×24)</span>
              </label>
              <label className="checkbox-row">
                <input type="checkbox" checked={showNozzleLabel} onChange={(e) => onToggleNozzleLabel(e.target.checked)} />
                <span>Floating Nozzle Telemetry Tag</span>
              </label>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
