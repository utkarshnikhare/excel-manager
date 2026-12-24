import { colIndexToExcelLetter } from './originalFileRegistry.js';
import { formatExcelSerialDate } from './propertyParser.js';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function highlightEscapedHtml(rawText, tokens = []) {
  const safeText = escapeHtml(rawText);
  if (!Array.isArray(tokens) || tokens.length === 0 || !rawText) return safeText;
  const cleanTokens = Array.from(new Set(
    tokens.map(t => String(t || '').trim()).filter(t => t.length >= 2)
  )).sort((a, b) => b.length - a.length);
  if (cleanTokens.length === 0) return safeText;

  const escapedRegexParts = cleanTokens.map(t => escapeHtml(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  try {
    const rx = new RegExp(`(${escapedRegexParts.join('|')})`, 'gi');
    return safeText.replace(rx, '<mark class="hit-mark">$1</mark>');
  } catch {
    return safeText;
  }
}

/**
 * Generates a self-contained HTML view of the entire raw spreadsheet scrolled
 * immediately vertically and horizontally to the exact target cell/row.
 */
export function buildRawSpreadsheetHtml({
  sourceFile = 'Uploaded File',
  sourceSheet = 'Sheet1',
  sheetView,
  highlightTokens = [],
  blobUrl = null
}) {
  const headers = Array.isArray(sheetView?.headers) ? sheetView.headers : [];
  const rows = Array.isArray(sheetView?.rows) ? sheetView.rows : [];
  const startRow = sheetView?.startRow || 1;
  const targetRowArrayIdx = typeof sheetView?.targetRowArrayIdx === 'number' ? sheetView.targetRowArrayIdx : -1;
  const exactRowNum = sheetView?.exactRowNum || (targetRowArrayIdx >= 0 ? startRow + targetRowArrayIdx : 2);
  const highlightedCols = sheetView?.highlightedColIndices instanceof Set
    ? sheetView.highlightedColIndices
    : new Set();
  const colCoords = Array.isArray(sheetView?.colCoords) ? sheetView.colCoords : [];
  const firstHighlightedCol = colCoords.length > 0 ? colCoords[0].index : 0;

  const coordColText = colCoords.length > 0
    ? colCoords.slice(0, 4).map(c => `Col ${c.letter} (${escapeHtml(c.header)})`).join(', ')
    : 'Exact Row';

  const headerCellsHtml = headers.map((h, cIdx) => {
    const isHitCol = highlightedCols.has(cIdx);
    return `<th class="${isHitCol ? 'hit-col-header' : ''}"><div class="col-letter">Col ${colIndexToExcelLetter(cIdx)}</div><div>${escapeHtml(h || `Col ${colIndexToExcelLetter(cIdx)}`)}</div></th>`;
  }).join('');

  const bodyRowsHtml = rows.map((rArr, rIdx) => {
    if (rIdx === 0) return '';
    const excelRowNum = startRow + rIdx;
    const isTargetRow = rIdx === targetRowArrayIdx;
    const cellsHtml = headers.map((h, cIdx) => {
      const rawCell = Array.isArray(rArr) ? rArr[cIdx] : '';
      const displayVal = /date|दिनांक/i.test(String(h)) ? formatExcelSerialDate(rawCell) : rawCell;
      const cellStr = displayVal !== undefined && displayVal !== null && displayVal !== '' ? String(displayVal) : '—';
      const isHitCell = isTargetRow && highlightedCols.has(cIdx);
      const isAnchorCell = isTargetRow && cIdx === firstHighlightedCol;
      const idAttr = isAnchorCell ? ' id="target-cell"' : '';
      const clsAttr = isHitCell ? ' class="hit-cell"' : '';
      const renderedVal = isTargetRow ? highlightEscapedHtml(cellStr, highlightTokens) : escapeHtml(cellStr);
      return `<td${idAttr}${clsAttr}>${renderedVal}</td>`;
    }).join('');

    return `<tr${isTargetRow ? ' id="target-row" class="target-row"' : ''}><td class="row-num">${isTargetRow ? `&#9654; ${excelRowNum}` : excelRowNum}</td>${cellsHtml}</tr>`;
  }).join('');

  const anchorLabel = colCoords.length > 0
    ? `${colCoords[0].letter}${exactRowNum}`
    : `Row ${exactRowNum}`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Raw File: ${escapeHtml(sourceFile)} (${anchorLabel})</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: #f8fafc; color: #0f172a; }
  .topbar {
    position: sticky; top: 0; z-index: 20;
    display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;
    padding: 12px 18px; background: #0f172a; color: #f8fafc; border-bottom: 3px solid #eab308;
    box-shadow: 0 4px 12px rgba(0,0,0,0.2);
  }
  .badges { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; font-size: 13px; }
  .badge { background: #1e293b; border: 1px solid #334155; padding: 4px 10px; border-radius: 6px; font-weight: 600; }
  .badge-hit { background: #facc15; color: #422006; border-color: #eab308; font-weight: 800; }
  .actions { display: flex; gap: 8px; align-items: center; }
  .btn {
    padding: 6px 12px; border-radius: 6px; font-weight: 700; font-size: 13px; cursor: pointer;
    text-decoration: none; border: none; display: inline-flex; align-items: center; gap: 5px;
  }
  .btn-jump { background: #2563eb; color: #fff; }
  .btn-dl { background: #334155; color: #f8fafc; }
  .sheet-wrap { width: 100%; height: calc(100vh - 64px); overflow: auto; }
  table { border-collapse: collapse; width: max-content; min-width: 100%; font-size: 13px; background: #fff; }
  thead th {
    position: sticky; top: 0; z-index: 10; background: #e2e8f0; color: #0f172a;
    border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; white-space: nowrap;
  }
  thead th.sticky-corner { left: 0; z-index: 15; text-align: center; }
  thead th.hit-col-header { background: #dbeafe; color: #1e40af; border-bottom: 2px solid #2563eb; }
  .col-letter { font-size: 11px; opacity: 0.7; }
  td { border: 1px solid #e2e8f0; padding: 7px 10px; min-width: 120px; max-width: 340px; word-break: break-word; vertical-align: top; }
  td.row-num {
    position: sticky; left: 0; z-index: 5; background: #f1f5f9; color: #475569;
    font-weight: 700; text-align: center; min-width: 64px; max-width: 72px;
  }
  tr.target-row td { background: #fef9c3; }
  tr.target-row td.row-num { background: #facc15; color: #422006; font-weight: 900; }
  td.hit-cell, #target-cell {
    background: #fde047 !important; color: #111827 !important; font-weight: 800;
    outline: 3px solid #2563eb; outline-offset: -2px;
  }
  mark.hit-mark { background: #f97316; color: #fff; padding: 0 3px; border-radius: 3px; }
</style>
</head>
<body>
  <div class="topbar">
    <div class="badges">
      <strong style="font-size:15px;">${escapeHtml(sourceFile)}</strong>
      <span class="badge">Sheet: ${escapeHtml(sourceSheet)}</span>
      <span class="badge badge-hit">Row #${exactRowNum} &bull; ${coordColText}</span>
    </div>
    <div class="actions">
      <button type="button" class="btn btn-jump" onclick="jumpToTarget()">Jump to Exact Cell (${escapeHtml(anchorLabel)})</button>
      ${blobUrl ? `<a class="btn btn-dl" href="${escapeHtml(blobUrl)}" download="${escapeHtml(sourceFile)}">Download Raw File</a>` : ''}
    </div>
  </div>
  <div class="sheet-wrap" id="sheetWrap">
    <table>
      <thead>
        <tr>
          <th class="sticky-corner">Row</th>
          ${headerCellsHtml}
        </tr>
      </thead>
      <tbody>
        ${bodyRowsHtml}
      </tbody>
    </table>
  </div>
  <script>
    function jumpToTarget() {
      var el = document.getElementById('target-cell') || document.getElementById('target-row');
      if (el && el.scrollIntoView) {
        el.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'center' });
      }
    }
    jumpToTarget();
    window.addEventListener('DOMContentLoaded', jumpToTarget);
    window.addEventListener('load', jumpToTarget);
  </script>
</body>
</html>`;
}

/**
 * Generates a self-contained raw PDF/Image page & line navigator HTML view
 * scrolled immediately to the exact extracted line and PDF page.
 */
export function buildRawDocumentHtml({
  sourceFile = 'Uploaded Document',
  isPdf = false,
  isImage = false,
  blobUrl = null,
  targetPage = 1,
  targetLine = null,
  rawText = '',
  highlightTokens = []
}) {
  const lines = String(rawText || '').split(/\r?\n/);
  let resolvedLineIdx = typeof targetLine === 'number' && targetLine >= 1 ? targetLine - 1 : -1;

  if (resolvedLineIdx < 0 && Array.isArray(highlightTokens) && highlightTokens.length > 0) {
    const cleanTokens = highlightTokens.map(t => String(t || '').trim().toLowerCase()).filter(t => t.length >= 2);
    if (cleanTokens.length > 0) {
      resolvedLineIdx = lines.findIndex(line => {
        const low = line.toLowerCase();
        return cleanTokens.some(tok => low.includes(tok));
      });
    }
  }
  const displayLineNum = resolvedLineIdx >= 0 ? resolvedLineIdx + 1 : 1;

  const linesHtml = lines.map((lineText, idx) => {
    const isHit = idx === resolvedLineIdx;
    const idAttr = isHit ? ' id="target-line"' : '';
    const clsAttr = isHit ? ' class="line-row target-line"' : ' class="line-row"';
    return `<div${idAttr}${clsAttr}><span class="line-num">${isHit ? `&#9654; ${idx + 1}` : idx + 1}</span><span class="line-text">${highlightEscapedHtml(lineText || ' ', highlightTokens)}</span></div>`;
  }).join('');

  const firstToken = Array.isArray(highlightTokens)
    ? highlightTokens.find(t => String(t || '').trim().length >= 2)
    : '';
  const pdfHash = `page=${targetPage}${firstToken ? `&search=${encodeURIComponent(String(firstToken).trim())}` : ''}`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Raw Document: ${escapeHtml(sourceFile)} (Page ${targetPage}, Line ${displayLineNum})</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: #f8fafc; color: #0f172a; }
  .topbar {
    position: sticky; top: 0; z-index: 20;
    display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;
    padding: 12px 18px; background: #0f172a; color: #f8fafc; border-bottom: 3px solid #eab308;
  }
  .badges { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; font-size: 13px; }
  .badge { background: #1e293b; border: 1px solid #334155; padding: 4px 10px; border-radius: 6px; font-weight: 600; }
  .badge-hit { background: #facc15; color: #422006; border-color: #eab308; font-weight: 800; }
  .btn { padding: 6px 12px; border-radius: 6px; font-weight: 700; font-size: 13px; cursor: pointer; text-decoration: none; border: none; }
  .btn-jump { background: #2563eb; color: #fff; }
  .btn-native { background: #334155; color: #f8fafc; }
  .layout { display: grid; grid-template-columns: ${blobUrl ? '1fr 1fr' : '1fr'}; height: calc(100vh - 60px); }
  .media-pane { border-right: 2px solid #cbd5e1; background: #fff; height: 100%; overflow: auto; }
  .media-pane iframe { width: 100%; height: 100%; border: none; }
  .media-pane img { max-width: 100%; display: block; margin: 12px auto; }
  .lines-pane { height: 100%; overflow: auto; padding: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; background: #fff; }
  .line-row { display: flex; gap: 12px; padding: 4px 8px; border-radius: 4px; border-bottom: 1px solid #f1f5f9; }
  .line-num { min-width: 52px; color: #64748b; text-align: right; user-select: none; font-weight: 600; }
  .line-text { white-space: pre-wrap; word-break: break-word; flex: 1; }
  .target-line { background: #fef08a; outline: 2px solid #eab308; font-weight: 700; }
  .target-line .line-num { color: #854d0e; font-weight: 900; }
  mark.hit-mark { background: #f97316; color: #fff; padding: 0 3px; border-radius: 3px; }
  @media (max-width: 900px) { .layout { grid-template-columns: 1fr; } .media-pane { height: 48vh; } }
</style>
</head>
<body>
  <div class="topbar">
    <div class="badges">
      <strong style="font-size:15px;">${escapeHtml(sourceFile)}</strong>
      <span class="badge">Page ${targetPage}</span>
      <span class="badge badge-hit">Line #${displayLineNum}</span>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      <button type="button" class="btn btn-jump" onclick="jumpToLine()">Jump to Exact Line (#${displayLineNum})</button>
      ${isPdf && blobUrl ? `<a class="btn btn-native" href="${escapeHtml(`${blobUrl}#${pdfHash}`)}">Open Native PDF (Page ${targetPage})</a>` : ''}
      ${isImage && blobUrl ? `<a class="btn btn-native" href="${escapeHtml(blobUrl)}" target="_blank" rel="noopener">Download Image</a>` : ''}
    </div>
  </div>
  <div class="layout">
    ${blobUrl ? `<div class="media-pane">${isPdf ? `<iframe title="${escapeHtml(sourceFile)}" src="${escapeHtml(`${blobUrl}#${pdfHash}`)}"></iframe>` : `<img src="${escapeHtml(blobUrl)}" alt="${escapeHtml(sourceFile)}" />`}</div>` : ''}
    <div class="lines-pane">${linesHtml}</div>
  </div>
  <script>
    function jumpToLine() {
      var el = document.getElementById('target-line');
      if (el && el.scrollIntoView) {
        el.scrollIntoView({ behavior: 'auto', block: 'center' });
      }
    }
    jumpToLine();
    window.addEventListener('DOMContentLoaded', jumpToLine);
    window.addEventListener('load', jumpToLine);
  </script>
</body>
</html>`;
}

/**
 * Opens the generated exact-coordinate raw file view in a new browser tab.
 */
export function openRawFileAtExactLocation({
  sourceFile,
  sourceSheet,
  isPdf,
  isImage,
  fileEntry,
  sheetView,
  targetPage = 1,
  targetLine = null,
  rawText = '',
  highlightTokens = []
}) {
  const html = (!isPdf && !isImage && sheetView)
    ? buildRawSpreadsheetHtml({
        sourceFile,
        sourceSheet,
        sheetView,
        highlightTokens,
        blobUrl: fileEntry?.blobUrl || null
      })
    : buildRawDocumentHtml({
        sourceFile,
        isPdf,
        isImage,
        blobUrl: fileEntry?.blobUrl || null,
        targetPage,
        targetLine,
        rawText,
        highlightTokens
      });

  if (typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof window === 'undefined') {
    return { html, url: null, opened: false };
  }

  const htmlBlob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const blobUrl = URL.createObjectURL(htmlBlob);
  const win = window.open(blobUrl, '_blank', 'noopener');

  if (!win) {
    const a = document.createElement('a');
    a.href = blobUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  setTimeout(() => {
    try {
      URL.revokeObjectURL(blobUrl);
    } catch {
      // Ignore cleanup errors
    }
  }, 120000);

  return { html, url: blobUrl, opened: Boolean(win) };
}
