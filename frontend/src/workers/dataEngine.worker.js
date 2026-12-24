import * as XLSX from 'xlsx';
import { extractWorksheetRecords } from '../utils/spreadsheetParser.js';
import { canonicalRecordHash, executeSmartSearch, getRowSearchBlob } from '../utils/searchLogic.js';
import { extractMatchedPeople } from '../utils/personAggregator.js';

let workerDataset = [];
let warmupTimer = null;

function isEncryptedError(err) {
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('password') || msg.includes('encrypt') || msg.includes('protected');
}

function parseBufferToWorkbookInWorker(arrayBuffer, fileName, password = null) {
  const data = new Uint8Array(arrayBuffer);
  const isCsv = typeof fileName === 'string' && fileName.toLowerCase().endsWith('.csv');
  const isTextFormat = typeof fileName === 'string' && /\.(csv|tsv|txt)$/i.test(fileName);
  const readOpts = { cellDates: false, ...(isCsv ? { raw: true } : {}) };

  if (password) {
    return XLSX.read(data, { type: 'array', password, ...readOpts });
  }

  if (data.length >= 2 && data[0] === 0xFF && data[1] === 0xFE) {
    try {
      const text = new TextDecoder('utf-16le').decode(data);
      return XLSX.read(text, { type: 'string', ...readOpts });
    } catch {
      // Fall through
    }
  }

  if (data.length >= 3 && data[0] === 0xEF && data[1] === 0xBB && data[2] === 0xBF) {
    try {
      const text = new TextDecoder('utf-8').decode(data);
      return XLSX.read(text, { type: 'string', ...readOpts });
    } catch {
      // Fall through
    }
  } else if (isTextFormat) {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
      return XLSX.read(text, { type: 'string', ...readOpts });
    } catch {
      // Fall through
    }
  }

  try {
    return XLSX.read(data, { type: 'array', ...readOpts });
  } catch (binaryErr) {
    if (isEncryptedError(binaryErr)) throw binaryErr;
    const text = new TextDecoder('utf-8').decode(data);
    return XLSX.read(text, { type: 'string', ...readOpts });
  }
}

function scheduleWorkerWarmup() {
  if (warmupTimer) {
    clearTimeout(warmupTimer);
    warmupTimer = null;
  }
  const total = workerDataset.length;
  if (total === 0) return;
  let idx = 0;

  function step() {
    const end = Math.min(idx + 500, total);
    while (idx < end) {
      getRowSearchBlob(workerDataset[idx]);
      idx++;
    }
    if (idx < total) {
      warmupTimer = setTimeout(step, 5);
    }
  }
  warmupTimer = setTimeout(step, 20);
}

self.onmessage = (event) => {
  const { id, type, payload } = event.data || {};

  if (type === 'PARSE_SPREADSHEET') {
    const { buffer, fileName, password } = payload || {};
    try {
      const workbook = parseBufferToWorkbookInWorker(buffer, fileName, password || null);
      const currentSheets = workbook?.SheetNames || [];
      if (currentSheets.length === 0) {
        self.postMessage({ id, ok: false, error: 'No sheets found' });
        return;
      }

      const fileRows = [];
      const seenHashes = new Set();
      const sheetNames = [];
      const headerOffsetNotes = [];
      const originalSheetsData = {};

      for (let s = 0; s < currentSheets.length; s++) {
        const sheetName = currentSheets[s];
        const ws = workbook.Sheets[sheetName];
        const { rows: sheetRows, headerRowOffset, originalSheet } = extractWorksheetRecords(
          XLSX,
          ws,
          workbook,
          fileName,
          sheetName
        );
        originalSheetsData[sheetName] = originalSheet;
        if (headerRowOffset > 0) {
          headerOffsetNotes.push(`${sheetName}: header row ${headerRowOffset + 1}`);
        }
        for (let r = 0; r < sheetRows.length; r++) {
          const enriched = sheetRows[r];
          const dedupeKey = `${fileName}_s${s}_${canonicalRecordHash(enriched)}`;
          if (!seenHashes.has(dedupeKey)) {
            seenHashes.add(dedupeKey);
            fileRows.push(enriched);
          }
        }
        if (!sheetNames.includes(sheetName)) sheetNames.push(sheetName);
      }

      self.postMessage({
        id,
        ok: true,
        rows: fileRows,
        sheetNames,
        originalSheetsData,
        headerOffsetNotes,
        sheetCount: currentSheets.length
      });
    } catch (err) {
      self.postMessage({
        id,
        ok: false,
        isEncrypted: isEncryptedError(err),
        error: err?.message || 'Workbook parse error'
      });
    }
    return;
  }

  if (type === 'SET_DATASET') {
    const rows = Array.isArray(payload?.rows) ? payload.rows : [];
    workerDataset = rows.map((r, idx) => ({ ...r, _wIdx: idx }));
    scheduleWorkerWarmup();
    self.postMessage({ id, ok: true, count: workerDataset.length });
    return;
  }

  if (type === 'SEARCH') {
    try {
      const { criteriaList = [], matchMode = 'AND', isGlobalExact = false, activePersonQuery = '' } = payload || {};
      const matched = executeSmartSearch(workerDataset, criteriaList, matchMode, isGlobalExact);
      const compactMatches = matched.map((r, rankIdx) => ({
        idx: r._wIdx,
        s: r._matchScore,
        t: r._matchTier,
        r: r._matchReason,
        mc: r._matchedColumns,
        ms: rankIdx < 100 ? r._matchedSnippet : ''
      }));
      const matchedPeople = matched.length > 0
        ? extractMatchedPeople(matched, activePersonQuery, 15)
        : [];

      self.postMessage({
        id,
        ok: true,
        matches: compactMatches,
        matchedPeople
      });
    } catch (err) {
      self.postMessage({ id, ok: false, error: err?.message || 'Worker search failed' });
    }
  }
};
