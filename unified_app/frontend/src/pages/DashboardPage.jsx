import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useRun } from '../context/RunContext.jsx';

export default function DashboardPage() {
  const [runs, setRuns] = useState([]);
  const [runsError, setRunsError] = useState(null);
  const [health, setHealth] = useState(null);
  const { setRunId } = useRun();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/runs');
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) setRuns(data.runs || []);
        } else if (!cancelled) {
          setRunsError('Could not load recent runs from backend.');
        }
      } catch {
        if (!cancelled) setRunsError('Backend unreachable — start FastAPI on port 8000 to view runs.');
      }
    })();

    (async () => {
      try {
        const res = await fetch('http://127.0.0.1:8000/health');
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) setHealth(data);
        }
      } catch {
        if (!cancelled) setHealth(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="dash-page">
      <main>
        <section className="hero wrap">
          <div className="hero-copy">
            <p className="eyebrow">
              <span className="eyebrow-line" /> PRECISION AGRICULTURE · DRONE SYSTEMS
            </p>
            <h1>
              Make every
              <br />
              <em>pass count.</em>
            </h1>
            <p className="hero-lede">
              A smarter way to plan agricultural spraying around the crop, the wind, and the way
              droplets actually travel.
            </p>
            <div className="hero-actions">
              <Link className="button button-light" to="/weed-detection">
                Launch Model 1 <span aria-hidden="true">→</span>
              </Link>
              <Link className="button button-outline" to="/simulator">
                Open 3D Simulator
              </Link>
            </div>
            <div className="health-strip">
              <span className={`health-pill ${health?.model_1?.loaded ? '' : 'offline'}`}>
                <span className="uni-status-dot" style={{ background: health?.model_1?.loaded ? '#4d8b31' : '#b83b3b' }} />
                Model 1: {health?.model_1?.loaded ? 'Ready' : 'Offline'}
              </span>
              <span className={`health-pill ${health?.model_2?.loaded ? '' : 'offline'}`}>
                <span className="uni-status-dot" style={{ background: health?.model_2?.loaded ? '#4d8b31' : '#b83b3b' }} />
                Model 2: {health?.model_2?.loaded ? 'Ready' : 'Offline'}
              </span>
              <span className={`health-pill ${health?.drift_model?.loaded ? '' : 'offline'}`}>
                <span className="uni-status-dot" style={{ background: health?.drift_model?.loaded ? '#4d8b31' : '#b83b3b' }} />
                3D Drift ML: {health?.drift_model?.loaded ? 'Ready' : 'Offline'}
              </span>
            </div>
          </div>
          <div className="hero-visual">
            <img
              src="/assets/image21.png"
              alt="Concept illustration of a precision spraying drone above a field with wind and crop sensors"
            />
            <div className="visual-caption">
              <span>01 / THE IDEA</span>
              <span>Crop-aware · drift-aware</span>
            </div>
          </div>
          <div className="hero-index" aria-hidden="true">
            ST / 01
          </div>
        </section>

        <section className="approach-section" id="approach">
          <div className="wrap">
            <div className="section-topline">
              <p className="eyebrow">THE UNIFIED PIPELINE</p>
              <span className="section-count">THREE CONNECTED MODULES</span>
            </div>
            <div className="approach-intro">
              <h2>
                See the crop.
                <br />
                <em>Then adapt the spray.</em>
              </h2>
              <p>
                Run RGB weedy-rice segmentation, allocate pesticide within a fixed 16 L tank budget,
                and simulate adaptive nozzle angles in 3D before taking it to the field.
              </p>
            </div>
            <div className="phase-grid-3">
              <Link className="phase-card" to="/weed-detection">
                <div className="phase-card-top">
                  <span>MODEL 01</span>
                  <span className="phase-arrow">↗</span>
                </div>
                <div className="phase-card-body">
                  <p className="phase-kicker">PRE-FLIGHT · SEGMENTATION</p>
                  <h3>Weedy Rice Detection</h3>
                  <p>
                    Upload an aerial RGB field image to run <strong>WeedyRice-UNet-v1</strong> and
                    generate the binary weed mask, 5×5 density grid overlay, and pixel percentage.
                  </p>
                  <div className="phase-tags">
                    <span>U-Net RGB</span>
                    <span>Density grid</span>
                    <span>Mask PNG</span>
                  </div>
                </div>
                <div className="phase-card-foot">
                  <span>/weed-detection</span>
                  <span>Open workspace →</span>
                </div>
              </Link>

              <Link className="phase-card" to="/spray-planner">
                <div className="phase-card-top">
                  <span>MODEL 02</span>
                  <span className="phase-arrow">↗</span>
                </div>
                <div className="phase-card-body">
                  <p className="phase-kicker">PLANNING · OPTIMIZATION</p>
                  <h3>Spray Planner</h3>
                  <p>
                    Run <strong>AgriDrift-SprayPlanner-RF-v1</strong> on a 10×10 grid using a fixed
                    16 L drone tank, prescribed dose per acre, and available tank volume.
                  </p>
                  <div className="phase-tags">
                    <span>Random Forest</span>
                    <span>16 L tank</span>
                    <span>CSV / JSON</span>
                  </div>
                </div>
                <div className="phase-card-foot">
                  <span>/spray-planner</span>
                  <span>Open workspace →</span>
                </div>
              </Link>

              <Link className="phase-card" to="/simulator">
                <div className="phase-card-top">
                  <span>MODULE 03</span>
                  <span className="phase-arrow">↗</span>
                </div>
                <div className="phase-card-body">
                  <p className="phase-kicker">DURING FLIGHT · 3D PHYSICS</p>
                  <h3>3D Drift Simulator</h3>
                  <p>
                    Explore droplet paths under wind, humidity, altitude, and adaptive gimbal tilt
                    over the actual density grid and spray plan loaded from your active run.
                  </p>
                  <div className="phase-tags">
                    <span>Three.js</span>
                    <span>Drift ML</span>
                    <span>Fail-safe</span>
                  </div>
                </div>
                <div className="phase-card-foot">
                  <span>/simulator</span>
                  <span>Open workspace →</span>
                </div>
              </Link>
            </div>
          </div>
        </section>

        <section className="runs-section wrap" id="recent-runs">
          <div className="runs-header">
            <div>
              <p className="eyebrow" style={{ marginBottom: 8 }}>
                SAVED ANALYSES
              </p>
              <h2>Recent pipeline runs</h2>
            </div>
            <Link className="pipe-btn-secondary" to="/weed-detection">
              + New field analysis
            </Link>
          </div>
          {runsError && <div className="pipe-error">{runsError}</div>}
          <div className="runs-table-wrap">
            <table className="runs-table">
              <thead>
                <tr>
                  <th>Run ID</th>
                  <th>Image</th>
                  <th>Weedy Rice %</th>
                  <th>Spray Plan</th>
                  <th>Created (UTC)</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {runs.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ color: '#788076', textAlign: 'center', padding: 24 }}>
                      No runs found yet. Upload an image in Weed Detection to create your first run.
                    </td>
                  </tr>
                ) : (
                  runs.map((r) => (
                    <tr key={r.run_id}>
                      <td style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: 12 }}>
                        {r.run_id.slice(0, 12)}…
                      </td>
                      <td>{r.input_filename}</td>
                      <td>
                        <strong>{Number(r.predicted_weedy_rice_pixel_percentage || 0).toFixed(2)}%</strong>
                      </td>
                      <td>
                        {r.has_spray_plan ? (
                          <span className="badge-soft badge-ready">
                            Planned ({Number(r.spray_summary?.total_allocated_pesticide_l ?? 0).toFixed(2)} L)
                          </span>
                        ) : (
                          <span className="badge-soft badge-pending">Pending</span>
                        )}
                      </td>
                      <td style={{ fontSize: 12, color: '#6b7268' }}>
                        {r.created_at_utc ? r.created_at_utc.replace('T', ' ').slice(0, 19) : '—'}
                      </td>
                      <td>
                        <div className="runs-actions">
                          <Link
                            className="runs-link"
                            to={`/spray-planner?run_id=${r.run_id}`}
                            onClick={() => setRunId(r.run_id)}
                          >
                            Spray Planner
                          </Link>
                          <Link
                            className="runs-link primary"
                            to={`/simulator?run_id=${r.run_id}`}
                            onClick={() => setRunId(r.run_id)}
                          >
                            3D Simulator
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="problem-section wrap" id="problem">
          <div className="section-heading">
            <p className="eyebrow">THE PROBLEM</p>
            <h2>
              Fixed settings meet
              <br />
              fields that keep changing.
            </h2>
          </div>
          <div className="problem-copy">
            <p className="body-large">
              Many spray drones follow fixed paths and settings. Wind, crop canopy, flight speed,
              and spray height can change across a field, sending droplets off target and leaving
              coverage uneven.
            </p>
            <div className="impact-row">
              <div className="impact-stat">
                <strong>
                  12.9<span>%</span>
                </strong>
                <span>of total spray travelled to non-target areas in a cited UAV paddy-field study</span>
              </div>
              <div className="impact-divider" />
              <p className="impact-note">
                Off-target spray means wasted chemical and greater exposure for neighbouring crops,
                soil, water, beneficial insects, and people working nearby.
              </p>
            </div>
            <p className="source-note">
              Source: study figure cited in the project presentation; full study citation is not
              included in the supplied deck.
            </p>
          </div>
        </section>

        <section className="demo-section wrap">
          <div className="demo-copy">
            <p className="eyebrow">WHY PHYSICS-INFORMED</p>
            <h2>
              Account for the air
              <br />
              between nozzle and crop.
            </h2>
            <p>
              Droplets do not travel in a straight line to the target. Wind direction and speed,
              droplet size, drone altitude, and canopy shape all affect where spray lands. The
              project uses a droplet trajectory model with grid search and PID control to find
              useful nozzle adjustments.
            </p>
            <div className="demo-details">
              <span className="detail-number">A</span>
              <div>
                <strong>Predict</strong>
                <span>Estimate wind-driven droplet movement and deposition.</span>
              </div>
              <span className="detail-number">B</span>
              <div>
                <strong>Adjust</strong>
                <span>Use nozzle angle and control response to improve the pass.</span>
              </div>
            </div>
          </div>
          <figure className="demo-figure">
            <img
              src="/assets/image25.gif"
              alt="Animated illustration of wind moving agricultural spray droplets away from the target crop"
            />
            <figcaption>
              <span>WIND EFFECT / DROPLET DRIFT</span>
              <span>Concept demonstration</span>
            </figcaption>
          </figure>
        </section>

        <section className="field-strip">
          <div className="wrap field-inner">
            <figure className="field-demo">
              <img
                src="/assets/image10.gif"
                alt="Animated demonstration of a drone spraying a crop field"
              />
              <figcaption>SPRAYING CONTEXT · PROJECT PRESENTATION</figcaption>
            </figure>
            <div className="field-copy">
              <p className="eyebrow">DESIGNED FOR FIELD USE</p>
              <h2>
                Useful to the people
                <br />
                doing the work.
              </h2>
              <p>
                The intended experience is a straightforward dashboard for farmers and service
                providers: review the field, understand the plan, and monitor a spray operation. A
                built-in fail-safe concept pauses spraying when wind or operating conditions are
                unsafe.
              </p>
              <div className="audiences">
                <span>Farmers</span>
                <span>Drone service providers</span>
                <span>FPOs &amp; cooperatives</span>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="wrap footer-inner">
          <span style={{ fontWeight: 800, letterSpacing: '0.12em', color: '#17251d' }}>
            STERNRITTERS · AGRIDRIFT AI
          </span>
          <span>Intelligent precision agricultural spraying</span>
          <span>Unified platform · Model 1 + Model 2 + 3D Simulator</span>
        </div>
      </footer>
    </div>
  );
}
