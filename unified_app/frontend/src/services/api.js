/**
 * AgriDrift AI — REST API Client for FastAPI Backend
 */

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');

async function request(path, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const body = await res.json();
        detail = body.detail || JSON.stringify(body);
      } catch {
        // Keep status fallback
      }
      throw new Error(detail);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  baseUrl: API_BASE,
  health: () => request('/health', { method: 'GET' }, 4000),
  getModelInfo: () => request('/model/info', { method: 'GET' }, 5000),
  getNozzles: () => request('/nozzles', { method: 'GET' }, 5000),
  predict: (payload) =>
    request('/predict', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  safetyCheck: (payload) =>
    request('/safety-check', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateConfig: (payload) =>
    request('/simulation/config', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  resetSimulation: () =>
    request('/simulation/reset', {
      method: 'POST',
    }),
  compareModes: (payload) =>
    request(
      '/simulation/compare',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      25000
    ),
  getCellControlPlan: async (payload) => {
    // Use relative /api path so Vite proxy forwards seamlessly to port 8000
    const res = await fetch('/api/cell-control-plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  },
};
