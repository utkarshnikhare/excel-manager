/**
 * originalFileRegistry.js
 *
 * In-memory registry of uploaded source files (Excel/CSV grids, PDFs, Images)
 * so "Open Original File" can navigate directly to the exact Sheet/Page, Column, and Line/Row.
 * Preserves 100% client-side privacy and does not modify protected storage.
 */

const fileStore = new Map();

export function colIndexToExcelLetter(index) {
  let num = Number(index);
  if (isNaN(num) || num < 0) return 'A';
  let letter = '';
  while (num >= 0) {
    letter = String.fromCharCode((num % 26) + 65) + letter;
    num = Math.floor(num / 26) - 1;
  }
  return letter;
}

export function registerOriginalFile(fileName, entry) {
  if (!fileName) return;
  const existing = fileStore.get(fileName);
  if (existing?.blobUrl && existing.blobUrl !== entry?.blobUrl && typeof URL !== 'undefined' && URL.revokeObjectURL) {
    try {
      URL.revokeObjectURL(existing.blobUrl);
    } catch {
      // Ignore revoke errors
    }
  }

  let blobUrl = entry?.blobUrl || null;
  if (!blobUrl && entry?.file && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    try {
      blobUrl = URL.createObjectURL(entry.file);
    } catch {
      blobUrl = null;
    }
  }

  fileStore.set(fileName, {
    ...entry,
    fileName,
    blobUrl
  });
}

export function getOriginalFile(fileName) {
  if (!fileName) return null;
  return fileStore.get(fileName) || null;
}

export function clearOriginalFiles() {
  for (const entry of fileStore.values()) {
    if (entry?.blobUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(entry.blobUrl);
      } catch {
        // Ignore revoke errors
      }
    }
  }
  fileStore.clear();
}
