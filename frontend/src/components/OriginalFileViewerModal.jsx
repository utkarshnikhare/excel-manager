import React, { useEffect, useMemo, useRef } from 'react';
import { getOriginalFile, colIndexToExcelLetter } from '../utils/originalFileRegistry';
import { formatExcelSerialDate } from '../utils/propertyParser';
import { renderHighlightedText } from '../utils/highlightHelper';
import { openRawFileAtExactLocation } from '../utils/rawFileNavigator';
import { useModalFocus } from '../utils/useModalFocus';

const OriginalFileViewerModal = ({ record, dataset = [], highlightTokens = [], onClose }) => {
  const modalRef = useRef(null);
  const closeButtonRef = useRef(null);
  const targetRowRef = useRef(null);
  const targetCellRef = useRef(null);
  const targetLineRef = useRef(null);

  useModalFocus({
    modalRef,
    onClose,
    initialFocusRef: closeButtonRef
  });

  const sourceFile = record?.source_file || 'Uploaded File';
  const sourceSheet = record?.source_sheet || 'Sheet1';
  const fileEntry = useMemo(() => getOriginalFile(sourceFile), [sourceFile]);

  const isPdf = fileEntry?.kind === 'pdf' || sourceFile.toLowerCase().endsWith('.pdf');
  const isImage = fileEntry?.kind === 'image' || /\.(png|jpe?g|webp|bmp)$/i.test(sourceFile);
  const targetPage = record?._sourcePage || 1;
  const targetLine = record?._sourceLine || null;

  // Build spreadsheet grid & exact target row + matched column coordinates
  const sheetView = useMemo(() => {
    if (isPdf || isImage) return null;

    const storedSheet = fileEntry?.sheets?.[sourceSheet] ||
      (fileEntry?.sheets ? Object.values(fileEntry.sheets)[0] : null);

    let headers = [];
    let rows;
    let startRow = 1;
    let targetRowArrayIdx = -1;

    if (storedSheet && Array.isArray(storedSheet.rows) && storedSheet.rows.length > 0) {
      startRow = storedSheet.startRow || 1;
      headers = storedSheet.headers || storedSheet.rows[0] || [];
      rows = storedSheet.rows;
      if (record?._sourceRowNumber) {
        targetRowArrayIdx = record._sourceRowNumber - startRow;
      }
      if (targetRowArrayIdx < 0 || targetRowArrayIdx >= rows.length) {
        // Fallback match by docno or first non-empty key
        const docStr = String(record?.docno || '').trim();
        if (docStr) {
          targetRowArrayIdx = rows.findIndex((r, idx) => idx > 0 && r.some(cell => String(cell).trim() === docStr));
        }
      }
    } else {
      // Reconstruct original sheet view from dataset if restored from IndexedDB across reloads
      const sameSheetRows = (Array.isArray(dataset) ? dataset : []).filter(
        r => (r.source_file || '') === sourceFile && (!r.source_sheet || r.source_sheet === sourceSheet)
      );
      const colSet = new Set();
      sameSheetRows.slice(0, 200).forEach(r => {
        const hdrs = Array.isArray(r._originalHeaders) && r._originalHeaders.length > 0
          ? r._originalHeaders
          : Object.keys(r).filter(k => !k.startsWith('_') && k !== 'source_file' && k !== 'source_sheet');
        hdrs.forEach(h => colSet.add(h));
      });
      headers = Array.from(colSet);
      rows = [
        headers,
        ...sameSheetRows.map(r => headers.map(h => r[h] ?? ''))
      ];
      const matchIdx = sameSheetRows.indexOf(record);
      targetRowArrayIdx = matchIdx >= 0 ? matchIdx + 1 : -1;
    }

    // Identify highlighted column indices (from matched search columns or primary fields)
    const matchedColsLower = new Set(
      (Array.isArray(record?._matchedColumns) ? record._matchedColumns : [])
        .map(c => String(c).toLowerCase().replace(/[\s_\-]+/g, ''))
    );

    const highlightedColIndices = new Set();
    headers.forEach((h, idx) => {
      const cleanH = String(h).toLowerCase().replace(/[\s_\-]+/g, '');
      if (matchedColsLower.has(cleanH)) {
        highlightedColIndices.add(idx);
      }
    });

    // If global search matched ('ALL'), highlight docno / party / name columns that hold non-empty data
    if (highlightedColIndices.size === 0) {
      headers.forEach((h, idx) => {
        const lowerH = String(h).toLowerCase();
        if (/(docno|name|seller|purchaser|party|flat|society)/.test(lowerH)) {
          highlightedColIndices.add(idx);
        }
      });
    }

    const exactRowNum = targetRowArrayIdx >= 0 ? startRow + targetRowArrayIdx : (record?._sourceRowNumber || 2);
    const colCoords = Array.from(highlightedColIndices).map(idx => ({
      index: idx,
      letter: colIndexToExcelLetter(idx),
      header: headers[idx] || `Col ${colIndexToExcelLetter(idx)}`
    }));

    const firstHighlightedColIdx = colCoords.length > 0 ? colCoords[0].index : 0;

    return {
      headers,
      rows,
      startRow,
      targetRowArrayIdx,
      exactRowNum,
      highlightedColIndices,
      firstHighlightedColIdx,
      colCoords
    };
  }, [isPdf, isImage, fileEntry, sourceSheet, record, dataset, sourceFile]);

  const effectiveTokens = useMemo(() => {
    if (Array.isArray(highlightTokens) && highlightTokens.length > 0) return highlightTokens;
    const auto = [];
    if (record?.sellerparty) auto.push(record.sellerparty);
    if (record?.purchaserparty) auto.push(record.purchaserparty);
    if (record?.docno) auto.push(String(record.docno));
    return auto;
  }, [highlightTokens, record]);

  const documentLines = useMemo(() => {
    if (!isPdf && !isImage) return [];
    const txt = record?._rawText || record?.pdf_text || record?.propertydescription || record?.extracted_ocr_text || '';
    if (!txt) return [];
    const lines = String(txt).split(/\r?\n/);
    let hitIdx = typeof targetLine === 'number' && targetLine >= 1 ? targetLine - 1 : -1;
    if (hitIdx < 0 && effectiveTokens.length > 0) {
      const lowerToks = effectiveTokens.map(t => String(t).toLowerCase()).filter(t => t.length >= 2);
      hitIdx = lines.findIndex(line => lowerToks.some(tok => line.toLowerCase().includes(tok)));
    }
    return lines.map((text, idx) => ({ num: idx + 1, text, isTarget: idx === hitIdx }));
  }, [isPdf, isImage, record, targetLine, effectiveTokens]);

  // Automatically scroll BOTH vertically (exact row/line) AND horizontally (exact column cell) on mount
  const targetRowIdx = sheetView?.targetRowArrayIdx ?? -1;
  useEffect(() => {
    const timer = requestAnimationFrame(() => {
      if (targetCellRef.current) {
        targetCellRef.current.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'center' });
      } else if (targetRowRef.current) {
        targetRowRef.current.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'center' });
      } else if (targetLineRef.current) {
        targetLineRef.current.scrollIntoView({ behavior: 'auto', block: 'center' });
      }
    });
    return () => cancelAnimationFrame(timer);
  }, [targetRowIdx, documentLines.length]);

  const handleOpenRawFile = () => {
    openRawFileAtExactLocation({
      sourceFile,
      sourceSheet,
      isPdf,
      isImage,
      fileEntry,
      sheetView,
      targetPage,
      targetLine,
      rawText: record?._rawText || record?.pdf_text || record?.propertydescription || record?.extracted_ocr_text || '',
      highlightTokens: effectiveTokens
    });
  };

  if (!record) return null;

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.7)',
        backdropFilter: 'blur(3px)',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        zIndex: 10000,
        padding: '1rem'
      }}
    >
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Original File Viewer: ${sourceFile}`}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        style={{
          outline: 'none',
          background: 'var(--bg-card)',
          color: 'var(--text-main)',
          borderRadius: '14px',
          width: '100%',
          maxWidth: '1080px',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          gap: '1rem',
          padding: '1.35rem',
          boxShadow: '0 24px 48px rgba(0,0,0,0.35)',
          border: '1px solid var(--border-color)',
          overflow: 'hidden'
        }}
      >
        {/* Header & Exact Location Banner */}
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '0.75rem',
          borderBottom: '1px solid var(--border-color)',
          paddingBottom: '0.85rem'
        }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <span style={{
                background: '#2563eb',
                color: '#fff',
                padding: '0.2rem 0.6rem',
                borderRadius: '6px',
                fontSize: '0.75rem',
                fontWeight: 700
              }}>
                📂 Original Uploaded File
              </span>
              <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800 }}>
                {sourceFile}
              </h2>
            </div>

            {/* Exact Coordinates Strip */}
            <div style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '0.5rem',
              marginTop: '0.55rem',
              fontSize: '0.8rem'
            }}>
              <span style={{
                background: 'var(--bg-main)',
                border: '1px solid var(--border-color)',
                padding: '0.2rem 0.55rem',
                borderRadius: '6px',
                fontWeight: 600
              }}>
                📄 {isPdf ? `Page ${targetPage}` : `Sheet: ${sourceSheet}`}
              </span>

              {!isPdf && !isImage && sheetView && (
                <span style={{
                  background: 'rgba(250, 204, 21, 0.2)',
                  border: '1px solid #eab308',
                  color: 'var(--text-main)',
                  padding: '0.2rem 0.55rem',
                  borderRadius: '6px',
                  fontWeight: 700
                }}>
                  📍 Exact Row / Line: #{sheetView.exactRowNum}
                </span>
              )}

              {isPdf && targetLine && (
                <span style={{
                  background: 'rgba(250, 204, 21, 0.2)',
                  border: '1px solid #eab308',
                  padding: '0.2rem 0.55rem',
                  borderRadius: '6px',
                  fontWeight: 700
                }}>
                  📍 Line: #{targetLine}
                </span>
              )}

              {sheetView?.colCoords?.length > 0 && (
                <span style={{
                  background: 'rgba(59, 130, 246, 0.12)',
                  border: '1px solid rgba(59, 130, 246, 0.3)',
                  color: '#2563eb',
                  padding: '0.2rem 0.55rem',
                  borderRadius: '6px',
                  fontWeight: 700
                }}>
                  🏛️ Column{sheetView.colCoords.length > 1 ? 's' : ''}:{' '}
                  {sheetView.colCoords.slice(0, 4).map(c => `${c.letter} (${c.header})`).join(', ')}
                </span>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            {(sheetView || isPdf || isImage) && (
              <button
                type="button"
                onClick={handleOpenRawFile}
                className="btn btn-primary"
                style={{ fontSize: '0.8rem', padding: '0.4rem 0.85rem' }}
                title="Open original uploaded file directly at the exact page, column, and row/line"
              >
                ↗️ Open Raw File
              </button>
            )}
            <button
              ref={closeButtonRef}
              type="button"
              onClick={onClose}
              aria-label="Close Original File Modal"
              title="Close Modal (Esc)"
              style={{
                background: 'var(--bg-main)',
                border: '1px solid var(--border-color)',
                borderRadius: '6px',
                padding: '0.4rem 0.7rem',
                fontWeight: 700,
                cursor: 'pointer',
                color: 'var(--text-muted)'
              }}
            >
              ✕
            </button>
          </div>
        </div>

        {/* Viewer Body */}
        <div style={{ flex: 1, overflow: 'auto', minHeight: '280px' }}>
          {isPdf ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', height: '100%' }}>
              {fileEntry?.blobUrl ? (
                <iframe
                  title={`Original PDF ${sourceFile} Page ${targetPage}`}
                  src={`${fileEntry.blobUrl}#page=${targetPage}`}
                  style={{
                    width: '100%',
                    height: '460px',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    background: '#fff'
                  }}
                />
              ) : (
                <div style={{ padding: '1rem', background: 'var(--bg-main)', borderRadius: '8px', border: '1px solid var(--border-color)', fontSize: '0.85rem' }}>
                  Original binary PDF preview is only held in memory during the upload session. Below is the exact extracted text at Page {targetPage}:
                </div>
              )}

              {documentLines.length > 0 && (
                <div style={{
                  background: 'rgba(250, 204, 21, 0.14)',
                  border: '1px solid #eab308',
                  borderRadius: '8px',
                  padding: '0.85rem'
                }}>
                  <div style={{ fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.45rem', color: '#854d0e' }}>
                    📍 Highlighted Extract — Page {targetPage}{targetLine ? `, Line ${targetLine}` : ''}:
                  </div>
                  <div style={{ fontFamily: 'monospace', fontSize: '0.82rem', lineHeight: 1.5, maxHeight: '260px', overflow: 'auto', background: 'var(--bg-card)', borderRadius: '6px', padding: '0.35rem' }}>
                    {documentLines.map((ln) => (
                      <div
                        key={ln.num}
                        ref={ln.isTarget ? targetLineRef : undefined}
                        style={{
                          display: 'flex',
                          gap: '0.6rem',
                          padding: '0.15rem 0.4rem',
                          borderRadius: '4px',
                          background: ln.isTarget ? 'rgba(250, 204, 21, 0.35)' : undefined,
                          fontWeight: ln.isTarget ? 700 : 400
                        }}
                      >
                        <span style={{ minWidth: '34px', color: 'var(--text-muted)', textAlign: 'right', userSelect: 'none' }}>
                          {ln.isTarget ? `▶ ${ln.num}` : ln.num}
                        </span>
                        <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                          {renderHighlightedText(ln.text, effectiveTokens)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : isImage ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', alignItems: 'center' }}>
              {fileEntry?.blobUrl ? (
                <img
                  src={fileEntry.blobUrl}
                  alt={`Original scan ${sourceFile}`}
                  style={{ maxWidth: '100%', maxHeight: '460px', borderRadius: '8px', border: '1px solid var(--border-color)' }}
                />
              ) : null}
              {record._rawText && (
                <pre style={{ width: '100%', margin: 0, padding: '0.85rem', background: 'var(--bg-main)', borderRadius: '8px', border: '1px solid var(--border-color)', whiteSpace: 'pre-wrap', fontSize: '0.82rem' }}>
                  {renderHighlightedText(record._rawText, effectiveTokens)}
                </pre>
              )}
            </div>
          ) : sheetView ? (
            /* Exact Original Spreadsheet Grid scrolled directly to target row & highlighted column */
            <div style={{ border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'auto', maxHeight: '62vh' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                <thead style={{ position: 'sticky', top: 0, zIndex: 2, background: 'var(--table-header-bg, #f8fafc)' }}>
                  <tr>
                    <th style={{
                      padding: '0.45rem 0.6rem',
                      borderBottom: '2px solid var(--border-color)',
                      borderRight: '1px solid var(--border-color)',
                      textAlign: 'center',
                      minWidth: '58px',
                      color: 'var(--text-muted)'
                    }}>
                      Row
                    </th>
                    {sheetView.headers.map((h, cIdx) => {
                      const isColMatch = sheetView.highlightedColIndices.has(cIdx);
                      return (
                        <th
                          key={cIdx}
                          style={{
                            padding: '0.45rem 0.6rem',
                            borderBottom: '2px solid var(--border-color)',
                            borderRight: '1px solid var(--border-color)',
                            textAlign: 'left',
                            background: isColMatch ? 'rgba(59, 130, 246, 0.16)' : undefined,
                            color: isColMatch ? '#1d4ed8' : 'var(--text-main)',
                            fontWeight: 700,
                            whiteSpace: 'nowrap'
                          }}
                        >
                          <div style={{ fontSize: '0.68rem', opacity: 0.75 }}>Col {colIndexToExcelLetter(cIdx)}</div>
                          <div>{String(h || `Col ${colIndexToExcelLetter(cIdx)}`)}</div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {sheetView.rows.map((rArr, rIdx) => {
                    // Skip row 0 if it's strictly the header already rendered in thead
                    if (rIdx === 0) return null;
                    const excelRowNum = sheetView.startRow + rIdx;
                    const isTargetRow = rIdx === sheetView.targetRowArrayIdx;
                    return (
                      <tr
                        key={rIdx}
                        ref={isTargetRow ? targetRowRef : undefined}
                        style={{
                          background: isTargetRow ? 'rgba(250, 204, 21, 0.22)' : undefined,
                          outline: isTargetRow ? '2px solid #eab308' : undefined
                        }}
                      >
                        <td style={{
                          padding: '0.45rem 0.6rem',
                          borderBottom: '1px solid var(--border-color)',
                          borderRight: '1px solid var(--border-color)',
                          textAlign: 'center',
                          fontWeight: isTargetRow ? 800 : 600,
                          color: isTargetRow ? '#854d0e' : 'var(--text-muted)',
                          background: isTargetRow ? 'rgba(250, 204, 21, 0.35)' : 'var(--bg-main)'
                        }}>
                          {isTargetRow ? `▶ ${excelRowNum}` : excelRowNum}
                        </td>
                        {sheetView.headers.map((h, cIdx) => {
                          const rawCell = rArr[cIdx];
                          const isTargetCell = isTargetRow && sheetView.highlightedColIndices.has(cIdx);
                          const isAnchorCell = isTargetRow && cIdx === sheetView.firstHighlightedColIdx;
                          const displayCell = /date|दिनांक/i.test(String(h)) ? formatExcelSerialDate(rawCell) : rawCell;
                          return (
                            <td
                              key={cIdx}
                              ref={isAnchorCell ? targetCellRef : undefined}
                              style={{
                                padding: '0.45rem 0.6rem',
                                borderBottom: '1px solid var(--border-color)',
                                borderRight: '1px solid var(--border-color)',
                                background: isTargetCell ? 'rgba(59, 130, 246, 0.22)' : undefined,
                                outline: isTargetCell ? '2px solid #2563eb' : undefined,
                                fontWeight: isTargetCell ? 700 : 400,
                                color: 'var(--text-main)',
                                minWidth: '110px',
                                maxWidth: '280px',
                                wordBreak: 'break-word',
                                verticalAlign: 'top'
                              }}
                            >
                              {displayCell !== undefined && displayCell !== null && displayCell !== ''
                                ? (isTargetCell || isTargetRow ? renderHighlightedText(String(displayCell), effectiveTokens) : String(displayCell))
                                : '—'}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};

export default OriginalFileViewerModal;
