import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';

const STORAGE_KEY = 'agridrift_active_run_id';
const RunContext = createContext(null);

function isValidRunId(id) {
  return typeof id === 'string' && /^[0-9a-f]{32}$/.test(id);
}

function readInitialRunId() {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('run_id');
    if (isValidRunId(fromUrl)) return fromUrl;
    const fromStorage = localStorage.getItem(STORAGE_KEY);
    if (isValidRunId(fromStorage)) return fromStorage;
  } catch {
    // Ignore storage/URL errors
  }
  return null;
}

export function RunProvider({ children }) {
  const [runId, setRunIdState] = useState(readInitialRunId);
  const [weedResult, setWeedResult] = useState(null);
  const [sprayPlan, setSprayPlan] = useState(null);
  const [loadingRun, setLoadingRun] = useState(false);

  const setRunId = useCallback((nextId) => {
    const clean = isValidRunId(nextId) ? nextId : null;
    setRunIdState(clean);
    try {
      if (clean) {
        localStorage.setItem(STORAGE_KEY, clean);
      } else {
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const clearActiveRun = useCallback(() => {
    setRunId(null);
    setWeedResult(null);
    setSprayPlan(null);
  }, [setRunId]);

  const hydrateRun = useCallback(async (id) => {
    if (!isValidRunId(id)) {
      setWeedResult(null);
      setSprayPlan(null);
      return;
    }
    setLoadingRun(true);
    try {
      const res = await fetch(`/runs/${id}/results.json`);
      if (res.ok) {
        const data = await res.json();
        setWeedResult(data);
      } else {
        setWeedResult(null);
      }
    } catch {
      setWeedResult(null);
    }

    try {
      const spRes = await fetch(`/runs/${id}/spray_plan.json`);
      if (spRes.ok) {
        const spData = await spRes.json();
        setSprayPlan(spData);
      } else {
        setSprayPlan(null);
      }
    } catch {
      setSprayPlan(null);
    } finally {
      setLoadingRun(false);
    }
  }, []);

  // Rehydrate on mount or when runId changes (unless already matching)
  useEffect(() => {
    if (!runId) {
      setWeedResult(null);
      setSprayPlan(null);
      return;
    }
    const needsWeed = !weedResult || weedResult.run_id !== runId;
    const needsSpray = !sprayPlan || (sprayPlan.run_id && sprayPlan.run_id !== runId);
    if (needsWeed || needsSpray) {
      hydrateRun(runId);
    }
  }, [runId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Also react if user navigates directly with ?run_id=...
  const syncRunFromUrl = useCallback(
    (search) => {
      try {
        const params = new URLSearchParams(search);
        const fromUrl = params.get('run_id');
        if (isValidRunId(fromUrl) && fromUrl !== runId) {
          setRunId(fromUrl);
        }
      } catch {
        // Ignore
      }
    },
    [runId, setRunId]
  );

  return (
    <RunContext.Provider
      value={{
        runId,
        setRunId,
        weedResult,
        setWeedResult,
        sprayPlan,
        setSprayPlan,
        loadingRun,
        hydrateRun,
        syncRunFromUrl,
        clearActiveRun,
      }}
    >
      {children}
    </RunContext.Provider>
  );
}

export function useRun() {
  const ctx = useContext(RunContext);
  if (!ctx) throw new Error('useRun must be used inside RunProvider');
  return ctx;
}
