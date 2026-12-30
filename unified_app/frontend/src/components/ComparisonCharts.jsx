import React, { useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
  Cell,
} from 'recharts';
import { BarChart3, FlaskConical, Cpu, RefreshCw } from 'lucide-react';
import { MiniHeatmapCanvas } from './DepositionHeatmap.jsx';

export default function ComparisonCharts({
  liveTelemetry,
  comparisonData,
  isComparing,
  onRunComparison,
  modelInfo,
  safetyLimits,
  backendOnline,
}) {
  const [activeTab, setActiveTab] = useState('live');

  const swathData = liveTelemetry?.swathProfile || [];
  const fateData = [
    { name: 'On-Target', value: liveTelemetry?.onTargetPct || 0, fill: '#15803d' },
    { name: 'Off-Target Drift', value: liveTelemetry?.driftPct || 0, fill: '#ea580c' },
    { name: 'Evaporated', value: liveTelemetry?.evapPct || 0, fill: '#0284c7' },
  ];

  const cm = comparisonData?.conventional?.metrics;
  const am = comparisonData?.agridrift_ai?.metrics;
  const dl = comparisonData?.deltas_ai_minus_conventional;

  const compareChartData =
    cm && am
      ? [
          { metric: 'Target Dep %', Conventional: cm.target_deposition_pct, 'AgriDrift AI': am.target_deposition_pct },
          { metric: 'Drift %', Conventional: cm.off_target_drift_pct, 'AgriDrift AI': am.off_target_drift_pct },
          { metric: 'Coverage %', Conventional: cm.coverage_pct, 'AgriDrift AI': am.coverage_pct },
          { metric: 'Uniformity CV %', Conventional: cm.uniformity_cv_pct, 'AgriDrift AI': am.uniformity_cv_pct },
        ]
      : [];

  const rfMetrics = modelInfo?.metrics?.random_forest;

  return (
    <div className="panel">
      <div className="tabs-bar">
        <div className="tabs-list">
          <button
            type="button"
            className={`tab-btn ${activeTab === 'live' ? 'active' : ''}`}
            onClick={() => setActiveTab('live')}
          >
            <BarChart3 size={13} /> Live Swath & Droplet Fate
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'compare' ? 'active' : ''}`}
            onClick={() => setActiveTab('compare')}
          >
            <FlaskConical size={13} /> Conventional vs AgriDrift AI
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'model' ? 'active' : ''}`}
            onClick={() => setActiveTab('model')}
          >
            <Cpu size={13} /> ML Model & Safety Specs
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="pill pill-demo" style={{ fontSize: 10 }}>
            SIMULATED METRICS — NOT FIELD MEASURED
          </span>
          <button
            type="button"
            className="btn btn-primary btn-xs"
            onClick={() => {
              setActiveTab('compare');
              onRunComparison();
            }}
            disabled={isComparing}
          >
            <RefreshCw size={12} />
            {isComparing ? 'Running Physics Pair…' : 'Run Side-by-Side Comparison'}
          </button>
        </div>
      </div>

      <div className="panel-body">
        {/* TAB 1: LIVE SWATH & DROPLET FATE */}
        {activeTab === 'live' && (
          <div className="charts-grid-2">
            <div className="subcard">
              <div className="subcard-title">
                <span>Live Cross-Field Deposition Profile (X-Axis, m)</span>
                <span className="control-hint">Green bars: inside 20 m target · Orange: drift zone</span>
              </div>
              <div style={{ width: '100%', height: 215 }}>
                <ResponsiveContainer>
                  <BarChart data={swathData} margin={{ top: 8, right: 14, left: -12, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8e3" />
                    <XAxis dataKey="x_m" tick={{ fontSize: 10 }} unit="m" />
                    <YAxis tick={{ fontSize: 10 }} unit="%" />
                    <Tooltip formatter={(val) => [`${val}%`, 'Deposition Share']} />
                    <ReferenceLine x={-10} stroke="#15803d" strokeDasharray="4 3" />
                    <ReferenceLine x={10} stroke="#15803d" strokeDasharray="4 3" />
                    <Bar dataKey="deposition_pct" radius={[3, 3, 0, 0]}>
                      {swathData.map((entry, idx) => (
                        <Cell key={idx} fill={entry.in_target ? '#16a34a' : '#ea580c'} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="subcard">
              <div className="subcard-title">
                <span>Live Simulated Droplet Fate & Uniformity</span>
              </div>
              <div style={{ width: '100%', height: 145 }}>
                <ResponsiveContainer>
                  <BarChart data={fateData} layout="vertical" margin={{ top: 4, right: 20, left: 10, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8e3" />
                    <XAxis type="number" domain={[0, 100]} unit="%" tick={{ fontSize: 10 }} />
                    <YAxis type="category" dataKey="name" width={92} tick={{ fontSize: 10.5 }} />
                    <Tooltip formatter={(val) => [`${val}%`, 'Share']} />
                    <Bar dataKey="value" radius={[0, 4, 4, 0]}>
                      {fateData.map((f, idx) => (
                        <Cell key={idx} fill={f.fill} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="btn-grid" style={{ marginTop: 6 }}>
                <div className="kv-row" style={{ borderBottom: 'none' }}>
                  <span className="kv-key">Uniformity CV:</span>
                  <span className="kv-val">{(liveTelemetry?.cvPct || 0).toFixed(1)}%</span>
                </div>
                <div className="kv-row" style={{ borderBottom: 'none' }}>
                  <span className="kv-key">Target Coverage:</span>
                  <span className="kv-val">{(liveTelemetry?.coveragePct || 0).toFixed(1)}%</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: CONVENTIONAL VS AGRIDRIFT AI */}
        {activeTab === 'compare' && (
          <>
            {!comparisonData ? (
              <div className="subcard" style={{ textAlign: 'center', padding: 26 }}>
                <p style={{ marginBottom: 10, color: 'var(--text-muted)' }}>
                  Click <strong>Run Side-by-Side Comparison</strong> to execute a paired Lagrangian
                  physics run with identical weather, nozzle, seed, and field bounds comparing
                  Conventional (fixed 0° nozzle, nominal pressure) vs AgriDrift AI (wind-compensated pitch/yaw & adaptive pressure).
                </p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onRunComparison}
                  disabled={isComparing}
                >
                  <RefreshCw size={13} /> {isComparing ? 'Running…' : 'Execute Paired Comparison'}
                </button>
              </div>
            ) : (
              <>
                <div className="charts-grid-compare">
                  <MiniHeatmapCanvas
                    heatmapData={comparisonData.conventional.heatmap}
                    title={`Conventional (0°, ${comparisonData.conventional.settings.spray_pressure_bar} bar)`}
                    subtitle={`Target: ${cm.target_deposition_pct}% · Drift: ${cm.off_target_drift_pct}%`}
                  />
                  <MiniHeatmapCanvas
                    heatmapData={comparisonData.agridrift_ai.heatmap}
                    title={`AgriDrift AI (${comparisonData.agridrift_ai.settings.spray_angle_deg}°, ${comparisonData.agridrift_ai.settings.spray_pressure_bar} bar)`}
                    subtitle={`Target: ${am.target_deposition_pct}% · Drift: ${am.off_target_drift_pct}%`}
                  />
                  <div className="subcard">
                    <div className="subcard-title">
                      <span>Simulated Metrics Comparison</span>
                      <span className="pill" style={{ fontSize: 9.5 }}>
                        {comparisonData.prediction_source || comparisonData.provenance}
                      </span>
                    </div>
                    <div style={{ width: '100%', height: 185 }}>
                      <ResponsiveContainer>
                        <BarChart data={compareChartData} margin={{ top: 6, right: 12, left: -12, bottom: 2 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8e3" />
                          <XAxis dataKey="metric" tick={{ fontSize: 10 }} />
                          <YAxis tick={{ fontSize: 10 }} unit="%" />
                          <Tooltip />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          <Bar dataKey="Conventional" fill="#64748b" radius={[3, 3, 0, 0]} />
                          <Bar dataKey="AgriDrift AI" fill="#15803d" radius={[3, 3, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>

                <div style={{ overflowX: 'auto', marginTop: 4 }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Simulated Metric</th>
                        <th style={{ textAlign: 'right' }}>Conventional (0°)</th>
                        <th style={{ textAlign: 'right' }}>AgriDrift AI</th>
                        <th style={{ textAlign: 'right' }}>Delta (AI − Conv)</th>
                        <th>Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>Target Zone Deposition (%)</td>
                        <td className="num">{cm.target_deposition_pct}%</td>
                        <td className="num">{am.target_deposition_pct}%</td>
                        <td className={`num ${dl.target_deposition_pct_pts >= 0 ? 'delta-good' : 'delta-warn'}`}>
                          {dl.target_deposition_pct_pts >= 0 ? '+' : ''}{dl.target_deposition_pct_pts} pp
                        </td>
                        <td>Higher is better</td>
                      </tr>
                      <tr>
                        <td>Off-Target Drift (%)</td>
                        <td className="num">{cm.off_target_drift_pct}%</td>
                        <td className="num">{am.off_target_drift_pct}%</td>
                        <td className={`num ${dl.off_target_drift_pct_pts <= 0 ? 'delta-good' : 'delta-warn'}`}>
                          {dl.off_target_drift_pct_pts >= 0 ? '+' : ''}{dl.off_target_drift_pct_pts} pp
                        </td>
                        <td>Lower is better</td>
                      </tr>
                      <tr>
                        <td>Deposition Uniformity CV (%)</td>
                        <td className="num">{cm.uniformity_cv_pct}%</td>
                        <td className="num">{am.uniformity_cv_pct}%</td>
                        <td className={`num ${dl.uniformity_cv_pct_pts <= 0 ? 'delta-good' : 'delta-warn'}`}>
                          {dl.uniformity_cv_pct_pts >= 0 ? '+' : ''}{dl.uniformity_cv_pct_pts} pp
                        </td>
                        <td>Lower CV = more uniform</td>
                      </tr>
                      <tr>
                        <td>Target Crop Coverage (%)</td>
                        <td className="num">{cm.coverage_pct}%</td>
                        <td className="num">{am.coverage_pct}%</td>
                        <td className={`num ${dl.coverage_pct_pts >= 0 ? 'delta-good' : 'delta-warn'}`}>
                          {dl.coverage_pct_pts >= 0 ? '+' : ''}{dl.coverage_pct_pts} pp
                        </td>
                        <td>Cells ≥ 25% ideal dose</td>
                      </tr>
                      <tr>
                        <td>Evaporated Loss (%)</td>
                        <td className="num">{cm.evaporated_pct}%</td>
                        <td className="num">{am.evaporated_pct}%</td>
                        <td className="num">{(am.evaporated_pct - cm.evaporated_pct).toFixed(2)} pp</td>
                        <td>D²-law humidity model</td>
                      </tr>
                      <tr>
                        <td>Est. Spray Consumption (L/ha)</td>
                        <td className="num">{cm.spray_consumption_l_ha}</td>
                        <td className="num">{am.spray_consumption_l_ha}</td>
                        <td className="num">{dl.consumption_l_ha_diff >= 0 ? '+' : ''}{dl.consumption_l_ha_diff}</td>
                        <td>From orifice Q ∝ √P law</td>
                      </tr>
                      <tr>
                        <td>Mission Time (s)</td>
                        <td className="num">{cm.mission_time_s}</td>
                        <td className="num">{am.mission_time_s}</td>
                        <td className="num">{dl.mission_time_s_diff.toFixed(1)}</td>
                        <td>Identical flight path</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div className="disclaimer-box">{comparisonData.disclaimer}</div>
              </>
            )}
          </>
        )}

        {/* TAB 3: ML MODEL & SAFETY SPECS */}
        {activeTab === 'model' && (
          <div className="charts-grid-2">
            <div className="subcard">
              <div className="subcard-title">
                <span>ML Controller Metadata & Holdout Evaluation</span>
                <span className="pill pill-demo">{modelInfo?.model_mode || 'DEMO'}</span>
              </div>
              <div className="kv-list">
                <div className="kv-row">
                  <span className="kv-key">Backend API Status</span>
                  <span className="kv-val">{backendOnline ? 'Connected (FastAPI)' : 'Offline (Fallback Mirror)'}</span>
                </div>
                <div className="kv-row">
                  <span className="kv-key">Model Name</span>
                  <span className="kv-val">{modelInfo?.model_name || 'AgriDrift-RF-DualRegressor'}</span>
                </div>
                <div className="kv-row">
                  <span className="kv-key">Dataset Source</span>
                  <span className="kv-val">{modelInfo?.data_source || 'SYNTHETIC_DEMO_PHYSICS_V1'}</span>
                </div>
                <div className="kv-row">
                  <span className="kv-key">Train / Holdout Split</span>
                  <span className="kv-val">
                    {modelInfo?.dataset_stats
                      ? `${modelInfo.dataset_stats.train_rows} / ${modelInfo.dataset_stats.test_rows} rows`
                      : '80% / 20% (no leakage)'}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-key">RF Angle MAE / RMSE</span>
                  <span className="kv-val">
                    {rfMetrics
                      ? `${rfMetrics.spray_angle_deg.mae}° / ${rfMetrics.spray_angle_deg.rmse}°`
                      : 'Fallback mode'}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-key">RF Pressure MAE / RMSE</span>
                  <span className="kv-val">
                    {rfMetrics
                      ? `${rfMetrics.spray_pressure_bar.mae} / ${rfMetrics.spray_pressure_bar.rmse} bar`
                      : 'Fallback mode'}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-key">XGBoost Comparison</span>
                  <span className="kv-val">
                    {modelInfo?.metrics?.xgboost_available ? 'Evaluated' : 'Not installed (optional)'}
                  </span>
                </div>
              </div>
              <div className="disclaimer-box" style={{ marginTop: 8 }}>
                {modelInfo?.disclaimer ||
                  'DEMO model trained on synthetic physics-heuristic samples to validate the ML pipeline. Metrics do NOT claim real-world field accuracy. Retrain via `python -m ml.train --csv field_trials.csv`.'}
              </div>
            </div>

            <div className="subcard">
              <div className="subcard-title">
                <span>Active Safety Bounds & Architecture Notes</span>
              </div>
              <div className="kv-list">
                <div className="kv-row">
                  <span className="kv-key">Wind Caution / Cutoff</span>
                  <span className="kv-val">
                    {safetyLimits?.wind_warning_ms ?? 5.0} / {safetyLimits?.wind_cutoff_ms ?? 8.0} m/s
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-key">Pressure Band (Nozzle)</span>
                  <span className="kv-val">
                    {safetyLimits?.effective_pressure_min_bar ?? '1.50'}–{safetyLimits?.effective_pressure_max_bar ?? '4.00'} bar
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-key">Gimbal Angle Bounds</span>
                  <span className="kv-val">
                    {safetyLimits?.effective_angle_min_deg ?? 0}°–{safetyLimits?.effective_angle_max_deg ?? 45}°
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-key">Humidity Policy</span>
                  <span className="kv-val">Evaporation only (DEMO)</span>
                </div>
                <div className="kv-row">
                  <span className="kv-key">Paddy U-Net (Module A)</span>
                  <span className="kv-val">Decoupled (training pending)</span>
                </div>
              </div>
              <div className="disclaimer-box" style={{ marginTop: 8 }}>
                All safety limits above are configurable simulation thresholds for demonstration —
                they are NOT universal pesticide label regulations or certified aviation rules.
                Replace nozzle specs & train CSV with validated field trials before real hardware trials.
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
