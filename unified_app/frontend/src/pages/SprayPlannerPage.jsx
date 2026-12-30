import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { useRun } from '../context/RunContext.jsx';

export default function SprayPlannerPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { runId, setRunId, weedResult, sprayPlan, setSprayPlan, syncRunFromUrl } = useRun();

  const [runs, setRuns] = useState([]);
  const [prescribed, setPrescribed] = useState('10');
  const [available, setAvailable] = useState('10');
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [cacheBust, setCacheBust] = useState(Date.now());

  useEffect(() => {
    syncRunFromUrl(location.search);
  }, [location.search, syncRunFromUrl]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/runs')
      .then((r) => (r.ok ? r.json() : { runs: [] }))
      .then((d) => {
        if (!cancelled) setRuns(d.runs || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const handleRunChange = (nextId) => {
    setRunId(nextId || null);
    setError('');
    setStatus('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!runId) {
      setError('Select a saved run or run Model 1 first.');
      return;
    }

    const prescribedNum = Number(prescribed);
    const availableNum = Number(available);
    if (!Number.isFinite(prescribedNum) || prescribedNum < 0) {
      setError('Prescribed pesticide per acre must be a number >= 0.');
      return;
    }
    if (!Number.isFinite(availableNum) || availableNum < 0 || availableNum > 16) {
      setError('Available pesticide in tank must be between 0 and 16 L.');
      return;
    }

    setSubmitting(true);
    setError('');
    setStatus('Running AgriDrift-SprayPlanner-RF-v1 and enforcing tank budget…');

    try {
      const res = await fetch('/api/spray-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          run_id: runId,
          prescribed_pesticide_l: prescribedNum,
          available_pesticide_l: availableNum,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Spray planner failed (HTTP ${res.status}).`);

      setSprayPlan(data);
      setCacheBust(Date.now());
      setStatus(
        data.budget_constrained
          ? 'Spray plan ready (effective prescribed / tank budget reached; remaining cells set to NO_SPRAY).'
          : 'Spray plan ready. All artifacts saved under this run folder.'
      );
    } catch (err) {
      setError(err.message || 'Spray planner failed.');
      setStatus('');
    } finally {
      setSubmitting(false);
    }
  };

  const openSimulator = () => {
    if (runId) navigate(`/simulator?run_id=${runId}`);
  };

  const mapUrl = sprayPlan?.download_urls?.spray_map_png || (runId ? `/runs/${runId}/spray_map.png` : null);
  const csvUrl = sprayPlan?.download_urls?.spray_grid_csv || (runId ? `/runs/${runId}/spray_grid.csv` : null);
  const jsonUrl = sprayPlan?.download_urls?.spray_plan_json || (runId ? `/runs/${runId}/spray_plan.json` : null);

  return (
    <div className="pipe-page">
      <div className="pipe-wrap">
        <div className="pipe-hero">
          <p className="eyebrow">MODEL 02 · AGRIDRIFT-SPRAYPLANNER-RF-V1</p>
          <h1>Plan variable-rate spraying</h1>
          <p>
            Uses Model 1&apos;s weedy-rice mask and density grid with a fixed{' '}
            <strong>16.0 L drone tank</strong>. Effective budget is computed as{' '}
            <code>min(available_pesticide_l, prescribed_pesticide_l)</code>.
          </p>
        </div>

        <div className="pipe-grid">
          <form className="pipe-card" onSubmit={handleSubmit}>
            <div className="pipe-step">02 / TANK &amp; DOSE INPUTS</div>
            <h2>Configure spray plan</h2>

            <label className="field-label" style={{ marginBottom: 14 }}>
              <span>Active Model 1 Run</span>
              <select value={runId || ''} onChange={(e) => handleRunChange(e.target.value)}>
                <option value="">— Select a run —</option>
                {runs.map((r) => (
                  <option key={r.run_id} value={r.run_id}>
                    {r.run_id.slice(0, 10)}… · {r.input_filename} ({Number(r.predicted_weedy_rice_pixel_percentage || 0).toFixed(1)}% weed)
                  </option>
                ))}
              </select>
            </label>

            {!runId && (
              <div className="pipe-error" style={{ marginBottom: 14 }}>
                No active run selected.{' '}
                <Link to="/weed-detection" style={{ fontWeight: 700, textDecoration: 'underline' }}>
                  Run Model 1 first →
                </Link>
              </div>
            )}

            <div className="form-grid-2">
              <label className="field-label">
                <span>Prescribed pesticide per acre (L)</span>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={prescribed}
                  onChange={(e) => setPrescribed(e.target.value)}
                  required
                />
              </label>
              <label className="field-label">
                <span>Available pesticide in tank (L · max 16 L)</span>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="16"
                  value={available}
                  onChange={(e) => setAvailable(e.target.value)}
                  required
                />
              </label>
            </div>

            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <button type="submit" className="pipe-btn" disabled={submitting || !runId}>
                {submitting ? 'Running spray planner…' : 'Generate spray plan →'}
              </button>
              {runId && sprayPlan && (
                <button type="button" className="pipe-btn pipe-btn-accent" onClick={openSimulator}>
                  Open in 3D Simulator →
                </button>
              )}
            </div>

            {status && <p className="pipe-status">{status}</p>}
            {error && <div className="pipe-error">{error}</div>}
          </form>

          <aside className="pipe-card">
            <div className="pipe-step">ACTIVE RUN SUMMARY</div>
            <h2>Tank &amp; field context</h2>
            <div className="metric-row">
              <span>Fixed tank capacity</span>
              <strong>16.00 L</strong>
            </div>
            <div className="metric-row">
              <span>Effective budget</span>
              <strong>
                {Math.min(Number(available) || 0, Number(prescribed) || 0).toFixed(2)} L
              </strong>
            </div>
            <div className="metric-row">
              <span>Model 1 weed coverage</span>
              <strong>
                {weedResult?.predicted_weedy_rice_pixel_percentage != null
                  ? `${Number(weedResult.predicted_weedy_rice_pixel_percentage).toFixed(2)}%`
                  : '—'}
              </strong>
            </div>
            {runId && (
              <div style={{ marginTop: 14 }}>
                <div className="pipe-step" style={{ marginBottom: 6 }}>DENSITY GRID PREVIEW</div>
                <div className="image-stage" style={{ minHeight: 150 }}>
                  <img
                    src={`/runs/${runId}/weedy_rice_density_grid.png`}
                    alt="Active run density grid"
                  />
                </div>
              </div>
            )}
          </aside>
        </div>

        {sprayPlan && (
          <section style={{ marginTop: 28 }}>
            <div className="cta-strip">
              <div>
                <div className="pipe-step" style={{ marginBottom: 4 }}>
                  {sprayPlan.budget_constrained ? 'BUDGET CONSTRAINED PLAN' : 'SPRAY PLAN READY'}
                </div>
                <div className="big-kpi">
                  {Number(sprayPlan.total_allocated_pesticide_l ?? 0).toFixed(2)} /{' '}
                  {Number(sprayPlan.effective_budget_l ?? sprayPlan.available_pesticide_l ?? 0).toFixed(2)} L
                </div>
                <div style={{ fontSize: 12.5, color: '#4d584b', marginTop: 4 }}>
                  Remaining in tank: <strong>{Number(sprayPlan.remaining_in_tank_l ?? sprayPlan.remaining_pesticide_l ?? 0).toFixed(2)} L</strong>
                </div>
              </div>
              <button type="button" className="pipe-btn" onClick={openSimulator}>
                Open in 3D Simulator →
              </button>
            </div>

            <div className="result-grid-2">
              <article className="pipe-card">
                <div className="result-card-head">
                  <div>
                    <div className="pipe-step">SPRAY MAP</div>
                    <h3>Grid priority heatmap (10×10)</h3>
                  </div>
                  {mapUrl && (
                    <a className="download-link" href={mapUrl} download>
                      Download PNG ↓
                    </a>
                  )}
                </div>
                <div className="image-stage">
                  {mapUrl && (
                    <img
                      src={`${mapUrl}?t=${cacheBust}`}
                      alt="Predicted spray priority heatmap"
                    />
                  )}
                </div>
              </article>

              <article className="pipe-card">
                <div className="pipe-step">ALLOCATION BREAKDOWN</div>
                <h3 style={{ margin: '2px 0 12px', font: '500 20px var(--serif)' }}>
                  Predicted spray distribution
                </h3>
                <div className="metric-row">
                  <span>Prescribed per acre</span>
                  <strong>{Number(sprayPlan.prescribed_pesticide_l ?? prescribed).toFixed(2)} L</strong>
                </div>
                <div className="metric-row">
                  <span>Available in tank</span>
                  <strong>{Number(sprayPlan.available_pesticide_l ?? available).toFixed(2)} L</strong>
                </div>
                <div className="metric-row">
                  <span>Allocated pesticide</span>
                  <strong>{Number(sprayPlan.total_allocated_pesticide_l ?? 0).toFixed(2)} L</strong>
                </div>
                <div className="metric-row">
                  <span>Remaining in tank</span>
                  <strong>{Number(sprayPlan.remaining_in_tank_l ?? sprayPlan.remaining_pesticide_l ?? 0).toFixed(2)} L</strong>
                </div>
                <div className="metric-row">
                  <span>HIGH_SPRAY (Full crop)</span>
                  <strong>{sprayPlan.zone_counts?.HIGH_SPRAY ?? 0} cells</strong>
                </div>
                <div className="metric-row">
                  <span>MEDIUM_SPRAY (Mixed)</span>
                  <strong>{sprayPlan.zone_counts?.MEDIUM_SPRAY ?? 0} cells</strong>
                </div>
                <div className="metric-row">
                  <span>LOW_SPRAY (Weedy)</span>
                  <strong>{sprayPlan.zone_counts?.LOW_SPRAY ?? 0} cells</strong>
                </div>
                <div className="metric-row">
                  <span>NO_SPRAY (Heavy weed / saved)</span>
                  <strong>{sprayPlan.zone_counts?.NO_SPRAY ?? 0} cells</strong>
                </div>
                <div style={{ display: 'flex', gap: 10, marginTop: 18, flexWrap: 'wrap' }}>
                  {csvUrl && (
                    <a className="pipe-btn-secondary" href={csvUrl} download>
                      Download CSV ↓
                    </a>
                  )}
                  {jsonUrl && (
                    <a className="pipe-btn-secondary" href={jsonUrl} download>
                      Download JSON ↓
                    </a>
                  )}
                </div>
              </article>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
