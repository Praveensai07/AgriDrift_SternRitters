import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import Dashboard from '../components/Dashboard.jsx';
import { useRun } from '../context/RunContext.jsx';

export default function SimulatorPage() {
  const location = useLocation();
  const { runId, sprayPlan, weedResult, syncRunFromUrl, clearActiveRun } = useRun();
  const [useRunOverlay, setUseRunOverlay] = useState(true);

  useEffect(() => {
    syncRunFromUrl(location.search);
  }, [location.search, syncRunFromUrl]);

  useEffect(() => {
    if (runId) setUseRunOverlay(true);
  }, [runId]);

  const activeRunId = useRunOverlay ? runId : null;
  const activeSprayPlan = useRunOverlay ? sprayPlan : null;

  return (
    <div>
      {runId && (
        <div className="sim-run-strip">
          <span>
            Active field run: <strong>{runId.slice(0, 12)}…</strong>
            {weedResult?.input_filename ? ` (${weedResult.input_filename})` : ''}
            {sprayPlan?.cells ? ` · ${sprayPlan.cells.length} spray cells loaded` : ' · Density grid texture active'}
          </span>
          <button type="button" onClick={() => setUseRunOverlay((v) => !v)}>
            {useRunOverlay ? 'Switch to Default Synthetic Field' : 'Load Active Run Field'}
          </button>
          <button type="button" onClick={clearActiveRun} style={{ marginLeft: 0 }}>
            Clear Run
          </button>
        </div>
      )}
      <Dashboard
        activeRunId={activeRunId}
        sprayPlan={activeSprayPlan}
        weedResult={useRunOverlay ? weedResult : null}
      />
    </div>
  );
}
