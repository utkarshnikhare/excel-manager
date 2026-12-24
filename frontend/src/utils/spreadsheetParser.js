import { enrichRow, formatExcelSerialDate } from './propertyParser.js';

/**
 * Propagates merged cell anchor values across a 2D worksheet grid so merged category/party headers
 * or spanned cells are never silently blanked out in downstream search.
 */
export function propagateMergedCells(ws, gridRows, rangeStartRow = 0, rangeStartCol = 0) {
  if (!Array.isArray(gridRows) || gridRows.length === 0) return gridRows;
  const merges = Array.isArray(ws?.['!merges']) ? ws['!merges'] : [];
  if (merges.length === 0) return gridRows;

  const grid = gridRows.map(r => (Array.isArray(r) ? [...r] : []));
  for (let m = 0; m < merges.length; m++) {
    const { s, e } = merges[m];
    const r0 = s.r - rangeStartRow;
    const c0 = s.c - rangeStartCol;
    const r1 = e.r - rangeStartRow;
    const c1 = e.c - rangeStartCol;
    if (r0 < 0 || c0 < 0 || r0 >= grid.length) continue;
    const anchorVal = grid[r0]?.[c0];
    if (anchorVal === undefined || anchorVal === null || String(anchorVal).trim() === '') continue;

    for (let r = r0; r <= Math.min(r1, grid.length - 1); r++) {
      if (!grid[r]) grid[r] = [];
      for (let c = c0; c <= c1; c++) {
        const existing = grid[r][c];
        if (existing === undefined || existing === null || String(existing).trim() === '') {
          grid[r][c] = anchorVal;
        }
      }
    }
  }
  return grid;
}

/**
 * Auto-detects the true column-header row inside spreadsheets that contain report titles,
 * export metadata, or blank banner rows above the table headers.
 */
export function detectHeaderRow(gridRows) {
  if (!Array.isArray(gridRows) || gridRows.length === 0) return 0;

  const scanLimit = Math.min(gridRows.length, 20);
  const row0 = Array.isArray(gridRows[0]) ? gridRows[0] : [];
  const row0NonEmpty = row0.map(v => String(v ?? '').trim()).filter(Boolean);
  // eslint-disable-next-line no-misleading-character-class
  const row0TextCells = row0NonEmpty.filter(v => /[A-Za-z\u0900-\u097F]/.test(v) && v.length <= 60);
  const row0Distinct = new Set(row0TextCells.map(v => v.toLowerCase()));
  if (row0NonEmpty.length >= 2 && row0Distinct.size >= 2) {
    return 0;
  }

  let bestIdx = 0;
  let bestScore = -1;
  for (let r = 0; r < scanLimit; r++) {
    const row = Array.isArray(gridRows[r]) ? gridRows[r] : [];
    const nonEmpty = row.map(v => String(v ?? '').trim()).filter(Boolean);
    if (nonEmpty.length < 2) continue;

    // eslint-disable-next-line no-misleading-character-class
    const textHeaders = nonEmpty.filter(v => /[A-Za-z\u0900-\u097F]/.test(v) && v.length <= 60 && !/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(v));
    const distinct = new Set(textHeaders.map(v => v.toLowerCase()));
    const nextRow = Array.isArray(gridRows[r + 1]) ? gridRows[r + 1] : [];
    const nextNonEmptyCount = nextRow.filter(v => String(v ?? '').trim() !== '').length;

    const score = (distinct.size * 3) + (nextNonEmptyCount >= 2 ? 4 : 0) - (r * 0.15);
    if (distinct.size >= 2 && score > bestScore) {
      bestScore = score;
      bestIdx = r;
    }
  }
  return bestIdx;
}

export function normalizeRowData(rawRow, fileName, sheetName, rowIdx, sourceRowNumber = null, isDate1904 = false) {
  const row = { ...rawRow };
  row.source_file = fileName;
  row.source_sheet = sheetName;
  row._sourceRowNumber = sourceRowNumber || (typeof rowIdx === 'number' ? rowIdx + 2 : 1);

  const keys = Object.keys(rawRow);
  const originalHeaders = [];
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k === '' || k.trim() === '') {
      delete row[k];
      const fallbackKey = `Column_${i + 1}`;
      originalHeaders.push(fallbackKey);
      if (row[fallbackKey] === undefined && rawRow[k] !== undefined && rawRow[k] !== '') {
        row[fallbackKey] = rawRow[k];
      }
      continue;
    }
    originalHeaders.push(k);
    if (/date|दिनांक/i.test(k) && rawRow[k] !== undefined && rawRow[k] !== '') {
      const formattedDate = formatExcelSerialDate(rawRow[k], isDate1904);
      row[k] = formattedDate;
    }
    const cleanKey = k.toLowerCase().replace(/[\s_-]+/g, '');
    if (cleanKey && row[cleanKey] === undefined) {
      row[cleanKey] = row[k];
    }
  }
  row._originalHeaders = originalHeaders;

  if (row.docno === undefined && (row.doc_no !== undefined || row.documentno !== undefined)) {
    row.docno = row.doc_no || row.documentno || '';
  }
  if (row.docname === undefined && (row.doc_name !== undefined || row.documentname !== undefined)) {
    row.docname = row.doc_name || row.documentname || '';
  }
  if (row.sellerparty === undefined && row.seller_party !== undefined) {
    row.sellerparty = row.seller_party || '';
  }
  if (row.purchaserparty === undefined && row.purchaser_party !== undefined) {
    row.purchaserparty = row.purchaser_party || '';
  }
  if (row.propertydescription === undefined && row.property_description !== undefined) {
    row.propertydescription = row.property_description || '';
  }
  if (row.registrationdate === undefined && row.registration_date !== undefined) {
    row.registrationdate = row.registration_date || '';
  }
  if (row.sroname === undefined && row.sro_name !== undefined) {
    row.sroname = row.sro_name || '';
  }
  if (row.srocode === undefined && row.sro_code !== undefined) {
    row.srocode = row.sro_code || '';
  }
  if (row.areaname === undefined && row.area_name !== undefined) {
    row.areaname = row.area_name || '';
  }
  if (row.consideration_amt === undefined && (row.consideration !== undefined || row.considerationamt !== undefined)) {
    row.consideration_amt = row.consideration || row.considerationamt || 0;
  }
  if (row.marketvalue === undefined && row.market_value !== undefined) {
    row.marketvalue = row.market_value || 0;
  }

  return enrichRow(row);
}

/**
 * Extracts structured row objects and sheet metadata from a SheetJS worksheet,
 * applying merged-cell propagation, automatic header-row detection, and 1900/1904 date support.
 */
export function extractWorksheetRecords(XLSX, ws, workbook, fileName, sheetName) {
  let startRow = 1;
  let startCol = 0;
  if (ws?.['!ref']) {
    try {
      const decoded = XLSX.utils.decode_range(ws['!ref']);
      startRow = decoded.s.r + 1;
      startCol = decoded.s.c;
    } catch {
      startRow = 1;
      startCol = 0;
    }
  }

  const rawGrid = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
  const gridRows = propagateMergedCells(ws, rawGrid, startRow - 1, startCol);
  if (gridRows.length === 0) {
    return { rows: [], headerRowOffset: 0, originalSheet: { startRow, headers: [], rows: [] } };
  }

  const headerIdx = detectHeaderRow(gridRows);
  const rawHeaderRow = Array.isArray(gridRows[headerIdx]) ? gridRows[headerIdx] : [];
  const maxCols = Math.max(
    rawHeaderRow.length,
    ...gridRows.slice(headerIdx + 1, headerIdx + 30).map(r => (Array.isArray(r) ? r.length : 0))
  );

  const usedHeaders = new Set();
  const resolvedHeaders = [];
  for (let c = 0; c < maxCols; c++) {
    const rawH = String(rawHeaderRow[c] ?? '').trim();
    let hName = rawH || `Column_${c + 1}`;
    if (usedHeaders.has(hName)) {
      hName = `${hName}_${c + 1}`;
    }
    usedHeaders.add(hName);
    resolvedHeaders.push(hName);
  }

  const isDate1904 = Boolean(workbook?.Workbook?.WBProps?.date1904);
  const enrichedRows = [];
  for (let r = headerIdx + 1; r < gridRows.length; r++) {
    const rowArr = Array.isArray(gridRows[r]) ? gridRows[r] : [];
    const hasAnyValue = rowArr.some(cell => cell !== undefined && cell !== null && String(cell).trim() !== '');
    if (!hasAnyValue) continue;

    const rawObj = {};
    for (let c = 0; c < resolvedHeaders.length; c++) {
      rawObj[resolvedHeaders[c]] = rowArr[c] !== undefined ? rowArr[c] : '';
    }
    const exactRowNum = startRow + r;
    enrichedRows.push(normalizeRowData(rawObj, fileName, sheetName, r - (headerIdx + 1), exactRowNum, isDate1904));
  }

  return {
    rows: enrichedRows,
    headerRowOffset: headerIdx,
    originalSheet: {
      startRow: startRow + headerIdx,
      headers: resolvedHeaders,
      rows: gridRows.slice(headerIdx, headerIdx + 10000)
    }
  };
}
