import React, { useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useRun } from '../context/RunContext.jsx';

function readableSize(bytes) {
  return bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(0)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function WeedDetectionPage() {
  const navigate = useNavigate();
  const { runId, setRunId, weedResult, setWeedResult, setSprayPlan } = useRun();

  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const inputRef = useRef(null);

  const pickFile = (selected) => {
    if (!selected) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(selected);
    setPreviewUrl(URL.createObjectURL(selected));
    setError('');
    setStatus('Ready to run WeedyRice-UNet-v1 segmentation.');
  };

  const clearFile = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(null);
    setPreviewUrl(null);
    if (inputRef.current) inputRef.current.value = '';
    setStatus('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!file) {
      setError('Choose a JPG, PNG, or TIFF field image first.');
      return;
    }
    setSubmitting(true);
    setError('');
    setStatus('Running RGB segmentation and generating 5×5 density grid…');

    try {
      const body = new FormData();
      body.append('image', file);
      const res = await fetch('/api/predict', { method: 'POST', body });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Prediction failed (HTTP ${res.status}).`);

      setRunId(data.run_id);
      setWeedResult(data);
      setSprayPlan(null);
      setStatus(`Model 1 complete (run ${data.run_id.slice(0, 8)}). Click "Run Next Model" to open the Spray Planner.`);
    } catch (err) {
      setError(err.message || 'Analysis failed.');
      setStatus('');
    } finally {
      setSubmitting(false);
    }
  };

  const goToNextModel = () => {
    const id = weedResult?.run_id || runId;
    if (id) {
      navigate(`/spray-planner?run_id=${id}`);
    }
  };

  return (
    <div className="pipe-page">
      <div className="pipe-wrap">
        <div className="pipe-hero">
          <p className="eyebrow">MODEL 01 · WEEDYRICE-UNET-V1</p>
          <h1>See where weedy rice appears</h1>
          <p>
            Upload an aerial RGB field image to generate the binary weedy-rice mask, density grid
            overlay, and pixel coverage percentage. Pass the resulting run directly into Model 2.
          </p>
        </div>

        <div className="pipe-grid">
          <form className="pipe-card" onSubmit={handleSubmit}>
            <div className="pipe-step">01 / IMAGE UPLOAD</div>
            <h2>Choose a field image</h2>
            <label
              className={`drop-zone ${dragOver ? 'drag-over' : ''}`}
              onDragEnter={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={(e) => { e.preventDefault(); setDragOver(false); }}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                pickFile(e.dataTransfer.files?.[0]);
              }}
            >
              <input
                ref={inputRef}
                type="file"
                accept="image/jpeg,image/png,image/tiff,.tif,.tiff"
                onChange={(e) => pickFile(e.target.files?.[0])}
              />
              <span className="drop-icon" aria-hidden="true">↑</span>
              <strong>{file ? 'Image selected' : 'Drop an image here'}</strong>
              <span style={{ fontSize: 12, color: '#6b7369' }}>
                {file ? 'Click to replace · JPG, PNG, or TIFF' : 'or click to browse · maximum 25 MB'}
              </span>
            </label>

            {file && previewUrl && (
              <div className="preview-row">
                <img src={previewUrl} alt="Selected field preview" />
                <div className="preview-meta">
                  <strong>{file.name}</strong>
                  <span>{readableSize(file.size)}</span>
                </div>
                <button type="button" className="clear-btn" onClick={clearFile} aria-label="Remove image">
                  ×
                </button>
              </div>
            )}

            <div style={{ marginTop: 16, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <button type="submit" className="pipe-btn" disabled={submitting}>
                {submitting ? 'Analyzing image…' : 'Analyze image →'}
              </button>
              {(weedResult?.run_id || runId) && (
                <button type="button" className="pipe-btn pipe-btn-accent" onClick={goToNextModel}>
                  Run Next Model →
                </button>
              )}
            </div>

            {status && <p className="pipe-status">{status}</p>}
            {error && <div className="pipe-error">{error}</div>}
          </form>

          <aside className="pipe-card">
            <div className="pipe-step">MODEL SCOPE</div>
            <h2>WeedyRice-UNet-v1</h2>
            <p style={{ fontSize: 13, color: '#586056', lineHeight: 1.65 }}>
              Segments <strong>weedy-rice pixels</strong> from RGB aerial images using the checkpoint
              in <code>WeedyRice_Model_Release</code>. Unmarked pixels can include healthy rice,
              soil, water, or other background.
            </p>
            <div className="metric-row">
              <span>Held-out weedy-rice IoU</span>
              <strong>68.29%</strong>
            </div>
            <div className="metric-row">
              <span>Held-out pixel accuracy</span>
              <strong>76.74%</strong>
            </div>
            <div className="metric-row">
              <span>Active run</span>
              <strong>{weedResult?.run_id ? weedResult.run_id.slice(0, 10) : runId ? runId.slice(0, 10) : 'None'}</strong>
            </div>
          </aside>
        </div>

        {weedResult && (
          <section style={{ marginTop: 28 }}>
            <div className="cta-strip">
              <div>
                <div className="pipe-step" style={{ marginBottom: 4 }}>PREDICTED WEED COVERAGE</div>
                <div className="big-kpi">
                  {Number(weedResult.predicted_weedy_rice_pixel_percentage || 0).toFixed(2)}%
                </div>
                <div style={{ fontSize: 12.5, color: '#4d584b', marginTop: 4 }}>
                  {weedResult.input_filename} · {weedResult.image_width} × {weedResult.image_height} px · Run{' '}
                  <code>{weedResult.run_id}</code>
                </div>
              </div>
              <button type="button" className="pipe-btn" onClick={goToNextModel}>
                Run Next Model (Spray Planner) →
              </button>
            </div>

            <div className="result-grid-2">
              <article className="pipe-card">
                <div className="result-card-head">
                  <div>
                    <div className="pipe-step">OUTPUT 01</div>
                    <h3>Weedy-rice mask</h3>
                  </div>
                  <a
                    className="download-link"
                    href={weedResult.artifacts?.mask || `/runs/${weedResult.run_id}/weedy_rice_mask.png`}
                    download
                  >
                    Download PNG ↓
                  </a>
                </div>
                <div className="image-stage">
                  <img
                    src={weedResult.artifacts?.mask || `/runs/${weedResult.run_id}/weedy_rice_mask.png`}
                    alt="Binary weedy-rice prediction mask"
                  />
                </div>
                <div className="legend-line">
                  <span><i className="swatch swatch-white" />White: predicted weedy rice</span>
                  <span><i className="swatch swatch-black" />Black: not predicted</span>
                </div>
              </article>

              <article className="pipe-card">
                <div className="result-card-head">
                  <div>
                    <div className="pipe-step">OUTPUT 02</div>
                    <h3>Weed &amp; vegetation density grid</h3>
                  </div>
                  <a
                    className="download-link"
                    href={weedResult.artifacts?.density_grid || `/runs/${weedResult.run_id}/weedy_rice_density_grid.png`}
                    download
                  >
                    Download PNG ↓
                  </a>
                </div>
                <div className="image-stage">
                  <img
                    src={weedResult.artifacts?.density_grid || `/runs/${weedResult.run_id}/weedy_rice_density_grid.png`}
                    alt="Weedy rice density grid overlay"
                  />
                </div>
                <div className="legend-line">
                  <span><i className="swatch swatch-red" />Red: predicted weedy rice</span>
                  <span><i className="swatch swatch-green" />Green: RGB vegetation proxy</span>
                </div>
              </article>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
