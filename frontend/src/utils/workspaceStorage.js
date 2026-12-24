// 100% Client-Side Native IndexedDB Workspace Storage with Compression & Chunked Safety
// Persists parsed datasets and workspace metadata locally on user's device (zero server transmission)

const DB_NAME = 'ExcelManagerDB';
const DB_VERSION = 1;
const STORE_NAME = 'workspaces';
const KEY_CURRENT = 'active_workspace';
const CHUNK_PREFIX = 'active_workspace_chunk_';
const MAX_CHUNK_BYTES = 12 * 1024 * 1024; // 12 MB safety ceiling per IndexedDB chunk

const TRANSIENT_KEYS = new Set([
  '_searchBlob',
  '_personEntriesCache',
  '_matchScore',
  '_matchTier',
  '_matchReason',
  '_matchedColumns',
  '_matchedSnippet',
  '_wIdx',
  '_isEnriched'
]);

let lastWorkspaceError = '';

export function getLastWorkspaceError() {
  return lastWorkspaceError;
}

export function stripTransientCaches(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => {
    if (!r || typeof r !== 'object') return r;
    const clean = {};
    const keys = Object.keys(r);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (!TRANSIENT_KEYS.has(k)) clean[k] = r[k];
    }
    return clean;
  });
}

export async function compressWorkspacePayload(obj) {
  const jsonStr = JSON.stringify(obj);
  const bytes = new TextEncoder().encode(jsonStr);
  if (typeof CompressionStream === 'undefined') {
    return { format: 'json-bytes', buffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  const compressedBuf = await new Response(stream).arrayBuffer();
  return { format: 'gzip-json', buffer: compressedBuf };
}

export async function decompressWorkspacePayload(format, buffer) {
  if (format === 'gzip-json') {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('DecompressionStream not supported in this browser');
    }
    const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
    const text = await new Response(stream).text();
    return JSON.parse(text);
  }
  if (format === 'json-bytes') {
    const text = new TextDecoder().decode(new Uint8Array(buffer));
    return JSON.parse(text);
  }
  throw new Error(`Unsupported workspace format: ${format}`);
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      return reject(new Error('IndexedDB is not supported in this environment.'));
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };

    request.onsuccess = (event) => {
      resolve(event.target.result);
    };

    request.onerror = (event) => {
      reject(new Error(`Failed to open IndexedDB: ${event.target.error?.message || 'Unknown error'}`));
    };
  });
}

async function deleteWorkspaceChunks(store) {
  return new Promise((resolve) => {
    if (typeof store.getAllKeys !== 'function') {
      resolve();
      return;
    }
    const keysReq = store.getAllKeys();
    keysReq.onsuccess = () => {
      const keys = Array.isArray(keysReq.result) ? keysReq.result : [];
      for (const k of keys) {
        if (typeof k === 'string' && k.startsWith(CHUNK_PREFIX)) {
          store.delete(k);
        }
      }
      resolve();
    };
    keysReq.onerror = () => resolve();
  });
}

export async function saveWorkspace(workspaceData) {
  lastWorkspaceError = '';
  try {
    const db = await openDatabase();
    const cleanedMaster = stripTransientCaches(workspaceData.masterData || []);
    const cleanedStaged = stripTransientCaches(workspaceData.stagedData || []);
    const savedAt = new Date().toISOString();
    const fileName = workspaceData.fileMeta?.fileName || 'Spreadsheet Workspace';

    // Compress heavy rows (~6-8x smaller in IndexedDB) cleanly while falling back safely
    let compressed = null;
    try {
      compressed = await compressWorkspacePayload({
        masterData: cleanedMaster,
        stagedData: cleanedStaged
      });
    } catch {
      compressed = null;
    }

    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);

      tx.oncomplete = () => resolve(true);
      tx.onerror = (e) => reject(new Error(`Transaction error: ${e.target.error?.message || 'Quota/Transaction failure'}`));
      tx.onabort = (e) => reject(new Error(`Transaction aborted: ${e.target.error?.message || 'Storage quota exceeded'}`));

      deleteWorkspaceChunks(store).then(() => {
        if (compressed && compressed.buffer) {
          const totalBytes = compressed.buffer.byteLength;
          if (totalBytes <= MAX_CHUNK_BYTES) {
            store.put({
              version: 2,
              format: compressed.format,
              payloadBuffer: compressed.buffer,
              fileMeta: workspaceData.fileMeta || null,
              savedAt,
              recordCount: cleanedMaster.length,
              fileName
            }, KEY_CURRENT);
          } else {
            const chunkCount = Math.ceil(totalBytes / MAX_CHUNK_BYTES);
            for (let c = 0; c < chunkCount; c++) {
              const start = c * MAX_CHUNK_BYTES;
              const end = Math.min(totalBytes, start + MAX_CHUNK_BYTES);
              store.put(compressed.buffer.slice(start, end), `${CHUNK_PREFIX}${c}`);
            }
            store.put({
              version: 2,
              chunked: true,
              chunkCount,
              format: compressed.format,
              fileMeta: workspaceData.fileMeta || null,
              savedAt,
              recordCount: cleanedMaster.length,
              fileName
            }, KEY_CURRENT);
          }
        } else {
          store.put({
            masterData: cleanedMaster,
            fileMeta: workspaceData.fileMeta || null,
            stagedData: cleanedStaged,
            savedAt,
            recordCount: cleanedMaster.length,
            fileName
          }, KEY_CURRENT);
        }
      });
    });
    return true;
  } catch (err) {
    lastWorkspaceError = err?.message || 'Storage quota exceeded or restricted';
    console.warn('Workspace auto-save error (IndexedDB):', err);
    return false;
  }
}

export async function loadWorkspace() {
  try {
    const db = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const getRequest = store.get(KEY_CURRENT);

      getRequest.onsuccess = async () => {
        const record = getRequest.result;
        if (!record) {
          resolve(null);
          return;
        }
        // Version 1 legacy plain-object workspace
        if (!record.version && Array.isArray(record.masterData)) {
          resolve(record);
          return;
        }
        // Version 2 compressed / chunked workspace
        try {
          let fullBuffer = record.payloadBuffer;
          if (record.chunked && record.chunkCount > 0) {
            const parts = [];
            let totalLen = 0;
            for (let c = 0; c < record.chunkCount; c++) {
              const buf = await new Promise((resPart, rejPart) => {
                const req = store.get(`${CHUNK_PREFIX}${c}`);
                req.onsuccess = () => resPart(req.result);
                req.onerror = (e) => rejPart(new Error(`Missing workspace chunk ${c}: ${e.target.error?.message}`));
              });
              if (!buf) throw new Error(`Corrupt workspace: chunk ${c} missing`);
              const u8 = new Uint8Array(buf);
              parts.push(u8);
              totalLen += u8.byteLength;
            }
            const merged = new Uint8Array(totalLen);
            let offset = 0;
            for (const p of parts) {
              merged.set(p, offset);
              offset += p.byteLength;
            }
            fullBuffer = merged.buffer;
          }
          const decoded = await decompressWorkspacePayload(record.format, fullBuffer);
          resolve({
            masterData: decoded.masterData || [],
            stagedData: decoded.stagedData || [],
            fileMeta: record.fileMeta || null,
            savedAt: record.savedAt,
            recordCount: record.recordCount || (decoded.masterData || []).length,
            fileName: record.fileName || 'Spreadsheet Workspace'
          });
        } catch (decodeErr) {
          lastWorkspaceError = decodeErr?.message || 'Corrupt saved workspace';
          console.warn('Workspace decompress/restore error:', decodeErr);
          resolve(null);
        }
      };
      getRequest.onerror = (e) => reject(new Error(`Failed to load workspace: ${e.target.error?.message}`));
      tx.onerror = (e) => reject(new Error(`Transaction error: ${e.target.error?.message}`));
    });
  } catch (err) {
    lastWorkspaceError = err?.message || 'IndexedDB unavailable';
    console.warn('Workspace restore error (IndexedDB):', err);
    return null;
  }
}

export async function clearWorkspace() {
  try {
    const db = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);

      tx.oncomplete = () => resolve(true);
      tx.onerror = (e) => reject(new Error(`Transaction error: ${e.target.error?.message}`));

      deleteWorkspaceChunks(store).then(() => {
        store.delete(KEY_CURRENT);
      });
    });
  } catch (err) {
    console.warn('Workspace clear error (IndexedDB):', err);
    return false;
  }
}
