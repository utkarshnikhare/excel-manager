// Client bridge to background dataEngine Web Worker with automatic main-thread fallback

let sharedWorker = null;
let reqCounter = 0;
const pendingRequests = new Map();
let syncedDatasetRef = null;
let syncedDatasetReady = false;

function getWorkerInstance() {
  if (typeof Worker === 'undefined') return null;
  if (sharedWorker) return sharedWorker;
  try {
    const worker = new Worker(new URL('../workers/dataEngine.worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (event) => {
      const { id, ...rest } = event.data || {};
      const entry = pendingRequests.get(id);
      if (!entry) return;
      pendingRequests.delete(id);
      entry.resolve(rest);
    };
    worker.onerror = (err) => {
      console.warn('DataEngine Worker error, falling back cleanly to main thread:', err?.message || err);
      for (const [, entry] of pendingRequests.entries()) {
        entry.resolve({ ok: false, fallbackRequired: true, error: err?.message || 'Worker error' });
      }
      pendingRequests.clear();
      try {
        worker.terminate();
      } catch {
        // Ignore cleanup errors
      }
      sharedWorker = null;
      syncedDatasetRef = null;
      syncedDatasetReady = false;
    };
    sharedWorker = worker;
    return sharedWorker;
  } catch {
    return null;
  }
}

function callWorker(type, payload) {
  const worker = getWorkerInstance();
  if (!worker) {
    return Promise.resolve({ ok: false, fallbackRequired: true });
  }
  const id = ++reqCounter;
  return new Promise((resolve) => {
    pendingRequests.set(id, { resolve });
    try {
      worker.postMessage({ id, type, payload });
    } catch (postErr) {
      pendingRequests.delete(id);
      resolve({ ok: false, fallbackRequired: true, error: postErr?.message });
    }
  });
}

export async function parseSpreadsheetOffThread(buffer, fileName, password = null) {
  const res = await callWorker('PARSE_SPREADSHEET', { buffer, fileName, password });
  if (res.ok && Array.isArray(res.rows)) {
    for (let i = 0; i < res.rows.length; i++) {
      try {
        Object.defineProperty(res.rows[i], '_isEnriched', {
          value: true,
          enumerable: false,
          configurable: true
        });
      } catch {
        // Ignore non-fatal metadata error
      }
    }
  }
  return res;
}

export async function syncDatasetToWorker(dataset) {
  if (!Array.isArray(dataset) || dataset.length === 0) {
    syncedDatasetRef = null;
    syncedDatasetReady = false;
    return false;
  }
  if (syncedDatasetRef === dataset && syncedDatasetReady) {
    return true;
  }
  syncedDatasetRef = dataset;
  syncedDatasetReady = false;
  const res = await callWorker('SET_DATASET', { rows: dataset });
  if (res.ok && syncedDatasetRef === dataset) {
    syncedDatasetReady = true;
    return true;
  }
  return false;
}

export function isWorkerDatasetReady(dataset) {
  return Boolean(syncedDatasetRef === dataset && syncedDatasetReady && getWorkerInstance());
}

export async function searchDatasetInWorker(dataset, criteriaList, matchMode, isGlobalExact, activePersonQuery = '') {
  if (!isWorkerDatasetReady(dataset)) {
    return { ok: false, fallbackRequired: true };
  }
  const res = await callWorker('SEARCH', {
    criteriaList,
    matchMode,
    isGlobalExact,
    activePersonQuery
  });
  if (!res.ok || !Array.isArray(res.matches)) {
    return { ok: false, fallbackRequired: true };
  }
  const hydratedRows = new Array(res.matches.length);
  for (let i = 0; i < res.matches.length; i++) {
    const m = res.matches[i];
    const row = dataset[m.idx];
    if (row) {
      row._matchScore = m.s;
      row._matchTier = m.t;
      row._matchReason = m.r;
      row._matchedColumns = m.mc;
      row._matchedSnippet = m.ms || '';
      hydratedRows[i] = row;
    }
  }
  return {
    ok: true,
    rows: hydratedRows.filter(Boolean),
    matchedPeople: Array.isArray(res.matchedPeople) ? res.matchedPeople : null
  };
}
