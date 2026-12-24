import React, { useState, useMemo, useEffect, useRef } from 'react';
import DeedDetailModal from './DeedDetailModal';
import PropertyTimelineModal from './PropertyTimelineModal';
import PersonProfileModal from './PersonProfileModal';
import OriginalFileViewerModal from './OriginalFileViewerModal';
import { formatINR, formatExcelSerialDate } from '../utils/propertyParser';
import { renderHighlightedText } from '../utils/highlightHelper';
import { isPersonNameColumn, splitPartyNames } from '../utils/personAggregator';
import { useModalFocus } from '../utils/useModalFocus';

export { renderHighlightedText };

function ViewChoiceModal({ row, onViewSoftware, onOpenOriginal, onClose }) {
  const modalRef = useRef(null);
  const closeButtonRef = useRef(null);

  useModalFocus({
    modalRef,
    onClose,
    initialFocusRef: closeButtonRef
  });

  if (!row) return null;

  const locationSummary = row._sourcePage
    ? `Page ${row._sourcePage}${row._sourceLine ? ` • Line #${row._sourceLine}` : ''}`
    : `${row.source_sheet || 'Sheet1'}${row._sourceRowNumber ? ` • Row #${row._sourceRowNumber}` : ''}`;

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
        backgroundColor: 'rgba(0, 0, 0, 0.55)',
        backdropFilter: 'blur(2px)',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        zIndex: 9999,
        padding: '1rem'
      }}
    >
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label="Choose How to View Record"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        style={{
          outline: 'none',
          background: 'var(--bg-card)',
          color: 'var(--text-main)',
          borderRadius: '14px',
          width: '100%',
          maxWidth: '460px',
          padding: '1.35rem',
          border: '1px solid var(--border-color)',
          boxShadow: '0 20px 40px rgba(0, 0, 0, 0.25)',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.9rem'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.75rem' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 800 }}>
              Choose View Option
            </h3>
            <p style={{ margin: '0.15rem 0 0 0', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              {row.docno ? `Doc #${row.docno} • ` : ''}{row.source_file || 'Uploaded Record'}
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close Modal"
            title="Close Modal (Esc)"
            style={{
              background: 'var(--bg-main)',
              border: '1px solid var(--border-color)',
              borderRadius: '6px',
              padding: '0.35rem 0.65rem',
              fontWeight: 700,
              cursor: 'pointer',
              color: 'var(--text-muted)'
            }}
          >
            ✕
          </button>
        </div>

        <button
          type="button"
          onClick={onViewSoftware}
          style={{
            textAlign: 'left',
            padding: '0.95rem 1rem',
            borderRadius: '10px',
            border: '1px solid rgba(59, 130, 246, 0.4)',
            background: 'rgba(59, 130, 246, 0.08)',
            color: 'var(--text-main)',
            cursor: 'pointer',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.25rem'
          }}
        >
          <span style={{ fontSize: '0.95rem', fontWeight: 800, color: '#2563eb' }}>
            📋 View Details in Our Software
          </span>
          <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
            Display all extracted details, financials, parties, and raw document text cleanly inside the software.
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenOriginal}
          style={{
            textAlign: 'left',
            padding: '0.95rem 1rem',
            borderRadius: '10px',
            border: '1px solid rgba(16, 185, 129, 0.4)',
            background: 'rgba(16, 185, 129, 0.08)',
            color: 'var(--text-main)',
            cursor: 'pointer',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.25rem'
          }}
        >
          <span style={{ fontSize: '0.95rem', fontWeight: 800, color: '#059669' }}>
            📂 Open Original File
          </span>
          <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
            Jump directly to <strong>{row.source_file || 'Source File'}</strong> ({locationSummary}) with column & line highlighted.
          </span>
        </button>
      </div>
    </div>
  );
}

const DataTable = ({ data, allData, onDeleteRow, searchTokens = [], onExportExcel, onExportCSV }) => {
  const [currentPage, setCurrentPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(25);
  const [sortConfig, setSortConfig] = useState({ key: null, direction: 'asc' });
  const [quickFilter, setQuickFilter] = useState('');
  const [viewChoiceRow, setViewChoiceRow] = useState(null);
  const [selectedDeed, setSelectedDeed] = useState(null);
  const [originalViewerRow, setOriginalViewerRow] = useState(null);
  const [selectedTimelineDeed, setSelectedTimelineDeed] = useState(null);
  const [selectedPersonName, setSelectedPersonName] = useState(null);
  const [hiddenCols, setHiddenCols] = useState(new Set([
    'internaldocumentnumber', 'micrno', 'bank_type', 'party_code', 'status', 'dateofexecution', 'source_sheet'
  ]));
  const [showColPicker, setShowColPicker] = useState(false);
  const [displayMode, setDisplayMode] = useState('table'); // 'table' or 'cards'
  const [tableLayout, setTableLayout] = useState('fit'); // 'fit' (Single-Screen No Scroll) or 'wide'

  const activeHighlightTokens = useMemo(() => {
    const tokens = [];
    if (searchTokens && Array.isArray(searchTokens)) {
      tokens.push(...searchTokens);
    }
    if (quickFilter.trim()) {
      tokens.push(...quickFilter.trim().split(/\s+/));
    }
    return tokens.filter(t => t.length >= 2);
  }, [searchTokens, quickFilter]);

  // Safe data array ensuring zero hook skips or crashes
  const safeData = useMemo(() => Array.isArray(data) ? data : [], [data]);
  const fullDataset = useMemo(() => (Array.isArray(allData) && allData.length > 0 ? allData : safeData), [allData, safeData]);

  // Extract all unique columns across uploaded files (fast sampled scan scales smoothly to 50,000+ rows)
  const allColumns = useMemo(() => {
    if (safeData.length === 0) return [];
    const colSet = new Set();
    const firstLimit = Math.min(safeData.length, 150);
    for (let i = 0; i < firstLimit; i++) {
      const keys = Object.keys(safeData[i]);
      for (let j = 0; j < keys.length; j++) {
        const k = keys[j];
        if (!k.startsWith('_')) colSet.add(k);
      }
    }
    if (safeData.length > 150) {
      const stride = Math.max(1, Math.floor((safeData.length - 150) / 150));
      for (let i = 150; i < safeData.length; i += stride) {
        const keys = Object.keys(safeData[i]);
        for (let j = 0; j < keys.length; j++) {
          const k = keys[j];
          if (!k.startsWith('_')) colSet.add(k);
        }
      }
    }
    const cols = Array.from(colSet);
    // Prioritize original casing (e.g. DocNo before docno) and deduplicate casing variants
    cols.sort((a, b) => {
      const aIsMixed = a !== a.toLowerCase();
      const bIsMixed = b !== b.toLowerCase();
      if (aIsMixed && !bIsMixed) return -1;
      if (!aIsMixed && bIsMixed) return 1;
      return 0;
    });
    const finalCols = [];
    const lowerSeen = new Set();
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i];
      const l = c.toLowerCase().replace(/[\s_\-]+/g, '');
      if (!lowerSeen.has(l)) {
        lowerSeen.add(l);
        finalCols.push(c);
      }
    }
    return finalCols;
  }, [safeData]);

  const isPropertyData = useMemo(() => {
    if (safeData.length === 0) return false;
    const first = safeData[0];
    return Boolean(first.docno || first.DocNo || first.society || first.consideration_amt || first.propertydescription || first.PropertyDescription);
  }, [safeData]);

  const hasMatchTier = useMemo(() => {
    if (safeData.length === 0) return false;
    if (safeData[0]?._matchTier) return true;
    const checkCount = Math.min(safeData.length, 30);
    for (let i = 1; i < checkCount; i++) {
      if (safeData[i]?._matchTier) return true;
    }
    return false;
  }, [safeData]);

  const visibleColumns = useMemo(() => {
    return allColumns.filter(c => !hiddenCols.has(c.toLowerCase()));
  }, [allColumns, hiddenCols]);

  // Reset page when data changes
  useEffect(() => {
    setCurrentPage(1);
  }, [data]);

  // 1. Quick in-table filter
  const filteredData = useMemo(() => {
    if (!quickFilter.trim()) return safeData;
    const q = quickFilter.toLowerCase();
    return safeData.filter(row =>
      allColumns.some(col => String(row[col] ?? '').toLowerCase().includes(q))
    );
  }, [safeData, allColumns, quickFilter]);

  // 2. Multi-type Column Sorting (Schwartzian precomputed keys — 6x faster on 7,500+ rows)
  const sortedData = useMemo(() => {
    if (!sortConfig.key) return filteredData;
    const key = sortConfig.key;
    const dir = sortConfig.direction === 'asc' ? 1 : -1;
    const keyed = new Array(filteredData.length);
    for (let i = 0; i < filteredData.length; i++) {
      const row = filteredData[i];
      const rawVal = row[key] ?? '';
      const num = rawVal !== '' ? Number(rawVal) : NaN;
      keyed[i] = {
        row,
        isNum: !isNaN(num),
        num,
        str: isNaN(num) ? String(rawVal).toLowerCase() : ''
      };
    }
    keyed.sort((a, b) => {
      if (a.isNum && b.isNum) return (a.num - b.num) * dir;
      const strA = a.isNum ? String(a.num) : a.str;
      const strB = b.isNum ? String(b.num) : b.str;
      if (strA < strB) return -1 * dir;
      if (strA > strB) return 1 * dir;
      return 0;
    });
    return keyed.map(item => item.row);
  }, [filteredData, sortConfig]);

  // 3. Pagination Logic (guard 'All' mode safely at 1,500 rows so DOM layout stays responsive)
  const totalEntries = sortedData.length;
  const totalPages = rowsPerPage === 'All' ? 1 : Math.ceil(totalEntries / rowsPerPage) || 1;
  const activePage = Math.min(currentPage, totalPages);

  const paginatedData = useMemo(() => {
    const slice = rowsPerPage === 'All'
      ? (sortedData.length > 1500 ? sortedData.slice(0, 1500) : sortedData)
      : sortedData.slice((activePage - 1) * rowsPerPage, (activePage - 1) * rowsPerPage + rowsPerPage);

    const result = [...slice];
    // Lazy snippet resolution for visible page rows beyond rank #100 (immutable copy avoids hook mutation)
    if (activeHighlightTokens.length > 0 && result.length > 0) {
      const toks = activeHighlightTokens.map(t => t.toLowerCase());
      const priCols = ['sellerparty', 'purchaserparty', 'propertydescription', 'docno', 'survey_no', 'flat_no', 'society', 'docname', 'pdf_text', 'extracted_ocr_text'];
      for (let i = 0; i < result.length; i++) {
        const row = result[i];
        if (!row || !row._matchTier || row._matchedSnippet) continue;
        const keys = [...priCols, ...Object.keys(row).filter(k => !k.startsWith('_') && !priCols.includes(k))];
        for (let k = 0; k < keys.length; k++) {
          const colKey = keys[k];
          const val = row[colKey];
          if (!val) continue;
          const strVal = String(val).trim();
          const low = strVal.toLowerCase();
          if (toks.some(t => low.includes(t))) {
            result[i] = {
              ...row,
              _matchedSnippet: `${colKey}: ${strVal.slice(0, 95)}${strVal.length > 95 ? '...' : ''}`
            };
            break;
          }
        }
      }
    }
    return result;
  }, [sortedData, activePage, rowsPerPage, activeHighlightTokens]);

  const handleSort = (col) => {
    setSortConfig(prev => {
      if (prev.key === col) {
        return { key: col, direction: prev.direction === 'asc' ? 'desc' : 'asc' };
      }
      return { key: col, direction: 'asc' };
    });
  };

  const getSortIcon = (col) => {
    if (sortConfig.key !== col) return ' ↕';
    return sortConfig.direction === 'asc' ? ' ▲' : ' ▼';
  };

  const toggleCol = (col) => {
    setHiddenCols(prev => {
      const next = new Set(prev);
      if (next.has(col)) {
        next.delete(col);
      } else {
        next.add(col);
      }
      return next;
    });
  };

  // Helper for cell rendering
  const renderCellContent = (col, val, row) => {
    if (val === undefined || val === null || val === '') return '—';

    // Currency values
    if (['consideration_amt', 'marketvalue', 'stampdutypaid', 'registrationfees'].includes(col)) {
      return (
        <span style={{ fontWeight: 600, color: col === 'consideration_amt' ? '#10b981' : 'var(--text-main)' }}>
          {formatINR(val)}
        </span>
      );
    }

    // Rate per sqft
    if (col === 'rate_per_sqft') {
      return (
        <span style={{ fontWeight: 700, color: '#3b82f6' }}>
          ₹ {Number(val).toLocaleString('en-IN')}
        </span>
      );
    }

    // Source File badge
    if (col === 'source_file') {
      return (
        <span style={{
          background: 'rgba(59, 130, 246, 0.1)',
          color: '#1d4ed8',
          border: '1px solid rgba(59, 130, 246, 0.25)',
          padding: '0.2rem 0.5rem',
          borderRadius: '5px',
          fontWeight: 600,
          fontSize: '0.78rem',
          whiteSpace: 'nowrap',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px'
        }} title={`Originating spreadsheet: ${val}`}>
          📁 {String(val)}
        </span>
      );
    }

    // Society badge
    if (col === 'society') {
      return (
        <span style={{
          background: 'rgba(59, 130, 246, 0.12)',
          color: '#3b82f6',
          padding: '0.2rem 0.5rem',
          borderRadius: '4px',
          fontWeight: 700,
          fontSize: '0.8rem',
          whiteSpace: 'nowrap'
        }}>
          {String(val)}
        </span>
      );
    }

    // Doc name badge
    if (col === 'docname') {
      return (
        <span style={{
          background: 'rgba(16, 185, 129, 0.12)',
          color: '#10b981',
          padding: '0.2rem 0.5rem',
          borderRadius: '4px',
          fontWeight: 600,
          fontSize: '0.8rem',
          whiteSpace: 'nowrap'
        }}>
          {String(val)}
        </span>
      );
    }

    // Doc number clickable
    if (col === 'docno') {
      return (
        <button
          onClick={() => setSelectedDeed(row)}
          style={{
            background: 'none',
            border: 'none',
            color: '#3b82f6',
            fontWeight: 700,
            cursor: 'pointer',
            padding: 0,
            textDecoration: 'underline'
          }}
          title="Click to view full Index-II deed summary"
        >
          #{val}
        </button>
      );
    }

    // Clickable Person / Party Name cells: selecting any name opens all records for that person across all files
    if (isPersonNameColumn(col)) {
      const partyNames = splitPartyNames(val);
      if (partyNames.length > 0) {
        return (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem', alignItems: 'center' }}>
            {partyNames.slice(0, 3).map((pName, pIdx) => {
              const labelText = pName.length > 42 ? `${pName.slice(0, 42)}...` : pName;
              return (
                <button
                  key={pIdx}
                  type="button"
                  onClick={() => setSelectedPersonName(pName)}
                  title={`Open full profile for ${pName} across all uploaded files`}
                  style={{
                    background: 'rgba(59, 130, 246, 0.08)',
                    border: '1px solid rgba(59, 130, 246, 0.22)',
                    borderRadius: '5px',
                    padding: '0.15rem 0.45rem',
                    color: 'var(--text-main)',
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    textAlign: 'left',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.25rem'
                  }}
                >
                  <span style={{ fontSize: '0.72rem', opacity: 0.8 }}>👤</span>
                  {renderHighlightedText(labelText, activeHighlightTokens)}
                </button>
              );
            })}
            {partyNames.length > 3 && (
              <span
                title={String(val)}
                onClick={() => setSelectedDeed(row)}
                style={{ fontSize: '0.75rem', color: '#3b82f6', cursor: 'pointer', fontWeight: 600 }}
              >
                +{partyNames.length - 3} more
              </span>
            )}
          </div>
        );
      }
    }

    // Long description truncation with safe in-cell highlighting
    if (col === 'propertydescription') {
      const s = String(val);
      const textToDisplay = s.length > 55 ? `${s.slice(0, 55)}...` : s;
      return (
        <span title={s} style={{ cursor: 'pointer' }} onClick={() => setSelectedDeed(row)}>
          {renderHighlightedText(textToDisplay, activeHighlightTokens)}
        </span>
      );
    }

    return renderHighlightedText(val, activeHighlightTokens);
  };

  // If no records at all
  if (safeData.length === 0) {
    return (
      <div style={{
        padding: '2.5rem 1.5rem',
        textAlign: 'center',
        background: 'var(--bg-main)',
        borderRadius: '12px',
        border: '1px dashed var(--border-color)',
        marginTop: '0.5rem'
      }}>
        <div style={{ fontSize: '2.2rem', marginBottom: '0.5rem' }}>🔍</div>
        <strong style={{ fontSize: '1.05rem', color: 'var(--text-main)', display: 'block', marginBottom: '0.35rem' }}>
          No records match your active filters
        </strong>
        <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', maxWidth: '500px', margin: '0 auto' }}>
          Try clearing the year or society filter, or searching for a different keyword.
        </p>
      </div>
    );
  }

  return (
    <div className="datatable-container" style={{ marginTop: '0.5rem' }}>
      {/* Top Bar: Rows Per Page & Quick Filter & Column Customizer */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '0.75rem',
        marginBottom: '1rem'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <label style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Show</label>
            <select
              value={rowsPerPage}
              onChange={(e) => {
                const val = e.target.value === 'All' ? 'All' : Number(e.target.value);
                setRowsPerPage(val);
                setCurrentPage(1);
              }}
              style={{
                padding: '0.35rem 0.5rem',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                background: 'var(--bg-card)',
                color: 'var(--text-main)',
                cursor: 'pointer',
                fontSize: '0.85rem'
              }}
            >
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
              <option value="All">All ({totalEntries})</option>
            </select>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>rows</span>
          </div>

          {/* Column Toggle Dropdown */}
          <div style={{ position: 'relative' }}>
            <button
              onClick={() => setShowColPicker(prev => !prev)}
              className="btn btn-outline"
              style={{ padding: '0.35rem 0.75rem', fontSize: '0.85rem' }}
            >
              👁️ Columns ({visibleColumns.length}/{allColumns.length})
            </button>

            {showColPicker && (
              <div style={{
                position: 'absolute',
                top: '100%',
                left: 0,
                marginTop: '0.4rem',
                background: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
                borderRadius: '8px',
                padding: '0.75rem',
                boxShadow: 'var(--shadow-md)',
                zIndex: 100,
                width: '240px',
                maxHeight: '260px',
                overflowY: 'auto'
              }}>
                <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '0.5rem' }}>
                  TOGGLE COLUMNS
                </div>
                {allColumns.map(col => (
                  <label key={col} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.8rem', padding: '0.2rem 0', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={!hiddenCols.has(col)}
                      onChange={() => toggleCol(col)}
                    />
                    <span style={{ textTransform: 'capitalize' }}>{col.replace(/_/g, ' ')}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
          {/* View Mode Toggle: Single-Screen Fit Table vs Wide Excel Scroll vs Cards */}
          <div style={{
            display: 'inline-flex',
            background: 'var(--bg-main)',
            border: '1px solid var(--border-color)',
            borderRadius: '6px',
            padding: '2px'
          }}>
            <button
              type="button"
              onClick={() => { setDisplayMode('table'); setTableLayout('fit'); }}
              style={{
                padding: '0.25rem 0.55rem',
                borderRadius: '4px',
                border: 'none',
                background: displayMode === 'table' && tableLayout === 'fit' ? '#3b82f6' : 'transparent',
                color: displayMode === 'table' && tableLayout === 'fit' ? '#fff' : 'var(--text-muted)',
                fontSize: '0.8rem',
                fontWeight: 600,
                cursor: 'pointer'
              }}
              title="All details wrapped cleanly on a single screen without horizontal arrows"
            >
              ⊞ Single Table
            </button>
            <button
              type="button"
              onClick={() => { setDisplayMode('table'); setTableLayout('wide'); }}
              style={{
                padding: '0.25rem 0.55rem',
                borderRadius: '4px',
                border: 'none',
                background: displayMode === 'table' && tableLayout === 'wide' ? '#3b82f6' : 'transparent',
                color: displayMode === 'table' && tableLayout === 'wide' ? '#fff' : 'var(--text-muted)',
                fontSize: '0.8rem',
                fontWeight: 600,
                cursor: 'pointer'
              }}
              title="Raw horizontal Excel columns"
            >
              ⇄ All Raw Columns
            </button>
            <button
              type="button"
              onClick={() => setDisplayMode('cards')}
              style={{
                padding: '0.25rem 0.55rem',
                borderRadius: '4px',
                border: 'none',
                background: displayMode === 'cards' ? '#3b82f6' : 'transparent',
                color: displayMode === 'cards' ? '#fff' : 'var(--text-muted)',
                fontSize: '0.8rem',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              🗂️ Cards
            </button>
          </div>
        </div>

        <div style={{ flex: '1 1 auto', maxWidth: '300px' }}>
          <input
            type="text"
            placeholder="🔍 In-table filter (e.g. Esfera, 16060, Flat 504)..."
            value={quickFilter}
            onChange={(e) => {
              setQuickFilter(e.target.value);
              setCurrentPage(1);
            }}
            style={{
              padding: '0.4rem 0.8rem',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              background: 'var(--bg-card)',
              color: 'var(--text-main)',
              fontSize: '0.85rem',
              width: '100%'
            }}
          />
        </div>
      </div>

      {displayMode === 'cards' ? (
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
          gap: '1rem',
          maxHeight: '560px',
          overflowY: 'auto',
          padding: '0.25rem'
        }}>
          {paginatedData.length > 0 ? (
            paginatedData.map((row, idx) => (
              <div
                key={idx}
                className="card"
                style={{
                  border: '1px solid var(--border-color)',
                  borderRadius: '10px',
                  padding: '1rem',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: '0.75rem',
                  boxShadow: 'var(--shadow-sm)',
                  background: 'var(--bg-card)'
                }}
              >
                <div>
                  {isPropertyData ? (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem', marginBottom: '0.5rem' }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', marginBottom: '0.25rem' }}>
                            <span style={{ fontSize: '0.7rem', fontWeight: 800, background: '#3b82f6', color: '#fff', padding: '0.15rem 0.45rem', borderRadius: '4px' }}>
                              Doc #{row.docno || 'N/A'}
                            </span>
                            {row._matchTier && (
                              <span style={{
                                fontSize: '0.68rem',
                                fontWeight: 700,
                                background: row._matchTier === 'EXACT' ? 'rgba(34, 197, 94, 0.15)' : (row._matchTier === 'PHONETIC' ? 'rgba(59, 130, 246, 0.15)' : 'rgba(168, 85, 247, 0.15)'),
                                color: row._matchTier === 'EXACT' ? '#15803d' : (row._matchTier === 'PHONETIC' ? '#1d4ed8' : '#7e22ce'),
                                border: `1px solid ${row._matchTier === 'EXACT' ? 'rgba(34, 197, 94, 0.4)' : (row._matchTier === 'PHONETIC' ? 'rgba(59, 130, 246, 0.4)' : 'rgba(168, 85, 247, 0.4)')}`,
                                padding: '0.12rem 0.45rem',
                                borderRadius: '9999px'
                              }} title={row._matchReason}>
                                {row._matchTier === 'EXACT' ? '🎯 100% Exact' : (row._matchTier === 'PHONETIC' ? '🔤 Phonetic Match' : '👥 Party Match')}
                              </span>
                            )}
                            {row.source_file && (
                              <span style={{
                                fontSize: '0.68rem',
                                fontWeight: 600,
                                background: 'rgba(59, 130, 246, 0.1)',
                                color: '#1d4ed8',
                                border: '1px solid rgba(59, 130, 246, 0.25)',
                                padding: '0.12rem 0.45rem',
                                borderRadius: '4px',
                                maxWidth: '160px',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap'
                              }} title={`Source File: ${row.source_file}`}>
                                📁 {row.source_file}
                              </span>
                            )}
                          </div>
                          <h4 style={{ margin: '0.2rem 0 0 0', fontSize: '0.95rem', color: 'var(--text-main)' }}>
                            {row.society || 'Residential Property'}
                          </h4>
                        </div>
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                          📅 {row.registrationdate || '—'}
                        </span>
                      </div>

                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginBottom: '0.65rem' }}>
                        {row.flat_no && (
                          <span style={{ fontSize: '0.75rem', background: 'rgba(236, 72, 153, 0.1)', color: '#ec4899', padding: '0.15rem 0.45rem', borderRadius: '4px', fontWeight: 600 }}>
                            🚪 Flat {row.flat_no}
                          </span>
                        )}
                        {row.carpet_sqft > 0 && (
                          <span style={{ fontSize: '0.75rem', background: 'rgba(16, 185, 129, 0.1)', color: '#10b981', padding: '0.15rem 0.45rem', borderRadius: '4px', fontWeight: 600 }}>
                            📐 {row.carpet_sqft} sq.ft
                          </span>
                        )}
                        {row.docname && (
                          <span style={{ fontSize: '0.75rem', background: 'var(--bg-main)', color: 'var(--text-muted)', padding: '0.15rem 0.45rem', borderRadius: '4px' }}>
                            📜 {row.docname}
                          </span>
                        )}
                      </div>

                      <div style={{
                        background: 'var(--bg-main)',
                        padding: '0.6rem 0.75rem',
                        borderRadius: '6px',
                        marginBottom: '0.65rem',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center'
                      }}>
                        <div>
                          <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>
                            Consideration
                          </div>
                          <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#10b981' }}>
                            {formatINR(row.consideration_amt)}
                          </div>
                        </div>
                        {row.rate_per_sqft > 0 && (
                          <div style={{ textAlign: 'right' }}>
                            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>
                              Rate / sq.ft
                            </div>
                            <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#3b82f6' }}>
                              ₹ {Number(row.rate_per_sqft).toLocaleString('en-IN')}
                            </div>
                          </div>
                        )}
                      </div>

                      <div style={{ fontSize: '0.78rem', color: 'var(--text-main)', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={row.purchaserparty}>
                          <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Buyer: </span>
                          {row.purchaserparty ? (
                            <button
                              type="button"
                              onClick={() => setSelectedPersonName(splitPartyNames(row.purchaserparty)[0] || row.purchaserparty)}
                              title={`Open full profile for ${row.purchaserparty} across all uploaded files`}
                              style={{
                                background: 'none',
                                border: 'none',
                                padding: 0,
                                color: '#2563eb',
                                fontWeight: 600,
                                cursor: 'pointer',
                                textDecoration: 'underline',
                                fontSize: 'inherit'
                              }}
                            >
                              {row.purchaserparty}
                            </button>
                          ) : '—'}
                        </div>
                        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={row.sellerparty}>
                          <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Seller: </span>
                          {row.sellerparty ? (
                            <button
                              type="button"
                              onClick={() => setSelectedPersonName(splitPartyNames(row.sellerparty)[0] || row.sellerparty)}
                              title={`Open full profile for ${row.sellerparty} across all uploaded files`}
                              style={{
                                background: 'none',
                                border: 'none',
                                padding: 0,
                                color: '#2563eb',
                                fontWeight: 600,
                                cursor: 'pointer',
                                textDecoration: 'underline',
                                fontSize: 'inherit'
                              }}
                            >
                              {row.sellerparty}
                            </button>
                          ) : '—'}
                        </div>
                      </div>
                    </>
                  ) : (
                    /* Systematic Generic Card for Any Data Type (Employees, Accounts, Sales, Inventory) */
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem', marginBottom: '0.6rem' }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', marginBottom: '0.25rem' }}>
                            <span style={{ fontSize: '0.7rem', fontWeight: 800, background: '#3b82f6', color: '#fff', padding: '0.15rem 0.45rem', borderRadius: '4px' }}>
                              #{rowsPerPage === 'All' ? idx + 1 : (activePage - 1) * rowsPerPage + idx + 1}
                            </span>
                            {row._matchTier && (
                              <span style={{
                                fontSize: '0.68rem',
                                fontWeight: 700,
                                background: row._matchTier === 'EXACT' ? 'rgba(34, 197, 94, 0.15)' : (row._matchTier === 'PHONETIC' ? 'rgba(59, 130, 246, 0.15)' : 'rgba(168, 85, 247, 0.15)'),
                                color: row._matchTier === 'EXACT' ? '#15803d' : (row._matchTier === 'PHONETIC' ? '#1d4ed8' : '#7e22ce'),
                                border: `1px solid ${row._matchTier === 'EXACT' ? 'rgba(34, 197, 94, 0.4)' : (row._matchTier === 'PHONETIC' ? 'rgba(59, 130, 246, 0.4)' : 'rgba(168, 85, 247, 0.4)')}`,
                                padding: '0.12rem 0.45rem',
                                borderRadius: '9999px'
                              }} title={row._matchReason}>
                                {row._matchTier === 'EXACT' ? '🎯 100% Exact' : (row._matchTier === 'PHONETIC' ? '🔤 Phonetic Match' : '👥 Party Match')}
                              </span>
                            )}
                            {row.source_file && (
                              <span style={{
                                fontSize: '0.68rem',
                                fontWeight: 600,
                                background: 'rgba(59, 130, 246, 0.1)',
                                color: '#1d4ed8',
                                border: '1px solid rgba(59, 130, 246, 0.25)',
                                padding: '0.12rem 0.45rem',
                                borderRadius: '4px',
                                maxWidth: '170px',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap'
                              }} title={`Source File: ${row.source_file}`}>
                                📁 {row.source_file}
                              </span>
                            )}
                          </div>
                          {(() => {
                            const primaryCol = visibleColumns[0] || allColumns[0];
                            const primaryVal = primaryCol ? row[primaryCol] : '';
                            if (isPersonNameColumn(primaryCol) && primaryVal) {
                              const firstPerson = splitPartyNames(primaryVal)[0] || String(primaryVal);
                              return (
                                <button
                                  type="button"
                                  onClick={() => setSelectedPersonName(firstPerson)}
                                  title={`Open full profile for ${firstPerson} across all uploaded files`}
                                  style={{
                                    margin: '0.2rem 0 0 0',
                                    fontSize: '1rem',
                                    color: '#2563eb',
                                    fontWeight: 700,
                                    background: 'none',
                                    border: 'none',
                                    padding: 0,
                                    cursor: 'pointer',
                                    textDecoration: 'underline',
                                    textAlign: 'left'
                                  }}
                                >
                                  👤 {String(primaryVal)}
                                </button>
                              );
                            }
                            return (
                              <h4 style={{ margin: '0.2rem 0 0 0', fontSize: '1rem', color: 'var(--text-main)', fontWeight: 700 }}>
                                {String(primaryVal || `Record #${idx + 1}`)}
                              </h4>
                            );
                          })()}
                        </div>
                      </div>

                      <div style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(2, 1fr)',
                        gap: '0.5rem',
                        background: 'var(--bg-main)',
                        padding: '0.65rem 0.75rem',
                        borderRadius: '8px',
                        border: '1px solid var(--border-color)'
                      }}>
                        {visibleColumns.filter(c => !['source_file', 'source_sheet', visibleColumns[0]].includes(c)).slice(0, 4).map(col => (
                          <div key={col} style={{ overflow: 'hidden' }}>
                            <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600, letterSpacing: '0.3px' }}>
                              {col.replace(/_/g, ' ')}
                            </div>
                            <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-main)', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
                              {String(row[col] ?? '—')}
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '0.5rem', borderTop: '1px solid var(--border-color)', flexWrap: 'wrap', gap: '0.35rem' }}>
                  <div style={{ display: 'flex', gap: '0.35rem' }}>
                    <button
                      onClick={() => setViewChoiceRow(row)}
                      className="btn btn-outline"
                      style={{ fontSize: '0.75rem', padding: '0.25rem 0.65rem', borderRadius: '4px' }}
                    >
                      📄 View
                    </button>
                    {isPropertyData && (row.flat_no || row.society) && (
                      <button
                        onClick={() => setSelectedTimelineDeed(row)}
                        className="btn btn-outline"
                        style={{
                          fontSize: '0.75rem',
                          padding: '0.25rem 0.65rem',
                          borderRadius: '4px',
                          borderColor: '#3b82f6',
                          color: '#2563eb'
                        }}
                        title="View chronological ownership and title history for this unit"
                      >
                        📜 Timeline
                      </button>
                    )}
                  </div>
                  {onDeleteRow && (
                    <button
                      onClick={() => onDeleteRow(row)}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.9rem', opacity: 0.8 }}
                      title="Delete row"
                    >
                      🗑️
                    </button>
                  )}
                </div>
              </div>
            ))
          ) : (
            <div style={{ gridColumn: '1 / -1', padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
              No matching records found.
            </div>
          )}
        </div>
      ) : tableLayout === 'fit' ? (
        /* Single-Screen Fit Table: All information visible on one screen with zero horizontal arrow scrolling */
        <div style={{ overflowX: 'auto', overflowY: 'auto', maxHeight: '600px', border: '1px solid var(--border-color)', borderRadius: '8px' }}>
          <table className="excel-table modern-table" style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse', textAlign: 'left', whiteSpace: 'normal' }}>
            <thead style={{ position: 'sticky', top: 0, backgroundColor: 'var(--bg-card)', zIndex: 1, borderBottom: '2px solid var(--border-color)' }}>
              {isPropertyData ? (
                <tr>
                  <th style={{ padding: '0.55rem 0.5rem', width: '9%', textAlign: 'center', fontSize: '0.8rem' }}># / View</th>
                  <th onClick={() => handleSort('docno')} style={{ padding: '0.55rem 0.5rem', width: '11%', cursor: 'pointer', fontSize: '0.8rem' }} title="Click to sort by Doc No">
                    Doc # & Date {getSortIcon('docno')}
                  </th>
                  <th onClick={() => handleSort('docname')} style={{ padding: '0.55rem 0.5rem', width: '12%', cursor: 'pointer', fontSize: '0.8rem' }} title="Click to sort by Deed Type">
                    Deed Type {getSortIcon('docname')}
                  </th>
                  <th onClick={() => handleSort('sellerparty')} style={{ padding: '0.55rem 0.5rem', width: '16%', cursor: 'pointer', fontSize: '0.8rem' }} title="Click to sort by Seller">
                    Seller (Party 1) {getSortIcon('sellerparty')}
                  </th>
                  <th onClick={() => handleSort('purchaserparty')} style={{ padding: '0.55rem 0.5rem', width: '16%', cursor: 'pointer', fontSize: '0.8rem' }} title="Click to sort by Buyer">
                    Buyer (Party 2) {getSortIcon('purchaserparty')}
                  </th>
                  <th onClick={() => handleSort('society')} style={{ padding: '0.55rem 0.5rem', width: '19%', cursor: 'pointer', fontSize: '0.8rem' }} title="Click to sort by Society">
                    Property, Flat & Details {getSortIcon('society')}
                  </th>
                  <th onClick={() => handleSort('consideration_amt')} style={{ padding: '0.55rem 0.5rem', width: '17%', cursor: 'pointer', fontSize: '0.8rem' }} title="Click to sort by Consideration">
                    Financials & Source {getSortIcon('consideration_amt')}
                  </th>
                  {onDeleteRow && (
                    <th style={{ padding: '0.55rem 0.4rem', width: '48px', textAlign: 'center', fontSize: '0.8rem' }}>Del</th>
                  )}
                </tr>
              ) : (
                <tr>
                  <th style={{ padding: '0.55rem 0.5rem', width: '95px', textAlign: 'center', fontSize: '0.8rem' }}># / View</th>
                  {hasMatchTier && (
                    <th style={{ padding: '0.55rem 0.5rem', width: '115px', textAlign: 'center', fontSize: '0.8rem' }}>Match</th>
                  )}
                  {(visibleColumns.length > 6 ? visibleColumns.slice(0, 5) : visibleColumns).map(col => (
                    <th
                      key={col}
                      onClick={() => handleSort(col)}
                      style={{ padding: '0.55rem 0.5rem', cursor: 'pointer', fontWeight: 600, fontSize: '0.8rem', whiteSpace: 'normal', wordBreak: 'break-word' }}
                      title="Click to sort"
                    >
                      {col.replace(/_/g, ' ')} {getSortIcon(col)}
                    </th>
                  ))}
                  {visibleColumns.length > 6 && (
                    <th style={{ padding: '0.55rem 0.5rem', fontSize: '0.8rem', width: '24%' }}>Additional Details</th>
                  )}
                  {onDeleteRow && (
                    <th style={{ padding: '0.55rem 0.4rem', width: '48px', textAlign: 'center', fontSize: '0.8rem' }}>Del</th>
                  )}
                </tr>
              )}
            </thead>
            <tbody>
              {paginatedData.length > 0 ? (
                paginatedData.map((row, idx) => {
                  const rowNumber = rowsPerPage === 'All' ? idx + 1 : (activePage - 1) * rowsPerPage + idx + 1;
                  if (isPropertyData) {
                    const regDateFormatted = formatExcelSerialDate(row.registrationdate || row.RegistrationDate || '');
                    const locNote = row._sourcePage
                      ? `Page ${row._sourcePage}`
                      : (row._sourceRowNumber ? `Row #${row._sourceRowNumber}` : (row.source_sheet || ''));

                    return (
                      <tr key={idx} style={{ borderBottom: '1px solid var(--border-color)', verticalAlign: 'top' }}>
                        {/* 1. # / View / Timeline */}
                        <td style={{ padding: '0.55rem 0.45rem', textAlign: 'center', whiteSpace: 'normal', verticalAlign: 'top' }}>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 700, marginBottom: '0.25rem' }}>
                            #{rowNumber}
                          </div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', alignItems: 'center' }}>
                            <button
                              type="button"
                              onClick={() => setViewChoiceRow(row)}
                              className="btn btn-outline"
                              style={{ padding: '0.2rem 0.45rem', fontSize: '0.73rem', borderRadius: '4px', width: '100%', justifyContent: 'center' }}
                            >
                              📄 View
                            </button>
                            {(row.flat_no || row.society) && (
                              <button
                                type="button"
                                onClick={() => setSelectedTimelineDeed(row)}
                                className="btn btn-outline"
                                style={{ padding: '0.2rem 0.45rem', fontSize: '0.72rem', borderRadius: '4px', borderColor: '#3b82f6', color: '#2563eb', width: '100%', justifyContent: 'center' }}
                                title="View chronological ownership and title history for this unit"
                              >
                                📜 Timeline
                              </button>
                            )}
                          </div>
                        </td>

                        {/* 2. Doc # & Date & Match */}
                        <td style={{ padding: '0.55rem 0.5rem', whiteSpace: 'normal', wordBreak: 'break-word', verticalAlign: 'top' }}>
                          <div style={{ marginBottom: '0.25rem' }}>
                            {renderCellContent('docno', row.docno || row.DocNo, row)}
                          </div>
                          <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-main)' }}>
                            📅 {regDateFormatted || '—'}
                          </div>
                          {(row.sroname || row.srocode) && (
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                              {row.sroname || ''}{row.srocode ? ` (#${row.srocode})` : ''}
                            </div>
                          )}
                          {row._matchTier && (
                            <div style={{ marginTop: '0.25rem', display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                              <span style={{
                                fontSize: '0.67rem',
                                fontWeight: 700,
                                padding: '0.1rem 0.4rem',
                                borderRadius: '9999px',
                                display: 'inline-block',
                                width: 'fit-content',
                                background: row._matchTier === 'EXACT' ? 'rgba(34, 197, 94, 0.15)' : (row._matchTier === 'PHONETIC' ? 'rgba(59, 130, 246, 0.15)' : 'rgba(168, 85, 247, 0.15)'),
                                color: row._matchTier === 'EXACT' ? '#15803d' : (row._matchTier === 'PHONETIC' ? '#1d4ed8' : '#7e22ce')
                              }} title={row._matchReason}>
                                {row._matchTier === 'EXACT' ? `🎯 Exact (${row._matchScore || 100}%)` : (row._matchTier === 'PHONETIC' ? `🔤 Phonetic (${row._matchScore || 85}%)` : `👥 Party (${row._matchScore || 70}%)`)}
                              </span>
                              {row._matchedSnippet && (
                                <span
                                  data-testid="matched-hit-snippet"
                                  style={{
                                    fontSize: '0.66rem',
                                    color: 'var(--text-muted)',
                                    background: 'rgba(250, 204, 21, 0.16)',
                                    border: '1px solid rgba(234, 179, 8, 0.35)',
                                    borderRadius: '4px',
                                    padding: '0.1rem 0.35rem',
                                    lineHeight: 1.25,
                                    wordBreak: 'break-word'
                                  }}
                                  title={row._matchedSnippet}
                                >
                                  📍 {row._matchedSnippet}
                                </span>
                              )}
                            </div>
                          )}
                        </td>

                        {/* 3. Deed Type */}
                        <td style={{ padding: '0.55rem 0.5rem', whiteSpace: 'normal', wordBreak: 'break-word', verticalAlign: 'top' }}>
                          <span style={{
                            display: 'inline-block',
                            background: 'rgba(16, 185, 129, 0.12)',
                            color: '#059669',
                            padding: '0.2rem 0.45rem',
                            borderRadius: '4px',
                            fontWeight: 600,
                            fontSize: '0.78rem',
                            lineHeight: 1.3
                          }}>
                            {renderHighlightedText(row.docname || row.DocName || '—', activeHighlightTokens)}
                          </span>
                          {row.dateofexecution && (
                            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                              Exec: {formatExcelSerialDate(row.dateofexecution)}
                            </div>
                          )}
                        </td>

                        {/* 4. Seller (Full wrapped clickable names - never truncated) */}
                        <td style={{ padding: '0.55rem 0.5rem', whiteSpace: 'normal', wordBreak: 'break-word', verticalAlign: 'top', fontSize: '0.8rem' }}>
                          {renderCellContent('sellerparty', row.sellerparty || row.SellerParty, row)}
                        </td>

                        {/* 5. Buyer (Full wrapped clickable names - never truncated) */}
                        <td style={{ padding: '0.55rem 0.5rem', whiteSpace: 'normal', wordBreak: 'break-word', verticalAlign: 'top', fontSize: '0.8rem' }}>
                          {renderCellContent('purchaserparty', row.purchaserparty || row.PurchaserParty, row)}
                        </td>

                        {/* 6. Property, Flat, Area & Full Description */}
                        <td style={{ padding: '0.55rem 0.5rem', whiteSpace: 'normal', wordBreak: 'break-word', verticalAlign: 'top', fontSize: '0.78rem' }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem', marginBottom: '0.25rem' }}>
                            {row.society && (
                              <span style={{ background: 'rgba(59, 130, 246, 0.12)', color: '#2563eb', padding: '0.1rem 0.4rem', borderRadius: '4px', fontWeight: 700, fontSize: '0.74rem' }}>
                                {renderHighlightedText(row.society, activeHighlightTokens)}
                              </span>
                            )}
                            {row.flat_no && (
                              <span style={{ background: 'rgba(236, 72, 153, 0.1)', color: '#db2777', padding: '0.1rem 0.4rem', borderRadius: '4px', fontWeight: 700, fontSize: '0.74rem' }}>
                                Flat {renderHighlightedText(row.flat_no, activeHighlightTokens)}
                              </span>
                            )}
                            {row.carpet_sqft > 0 && (
                              <span style={{ background: 'rgba(16, 185, 129, 0.1)', color: '#059669', padding: '0.1rem 0.4rem', borderRadius: '4px', fontWeight: 600, fontSize: '0.74rem' }}>
                                {row.carpet_sqft} sq.ft
                              </span>
                            )}
                          </div>
                          {row.propertydescription && (
                            <div style={{ color: 'var(--text-main)', lineHeight: 1.35, fontSize: '0.76rem' }}>
                              {renderHighlightedText(row.propertydescription, activeHighlightTokens)}
                            </div>
                          )}
                        </td>

                        {/* 7. Financials & Source File Location */}
                        <td style={{ padding: '0.55rem 0.5rem', whiteSpace: 'normal', wordBreak: 'break-word', verticalAlign: 'top', fontSize: '0.78rem' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}>
                            <div>
                              <span style={{ color: 'var(--text-muted)', fontSize: '0.7rem' }}>Cons: </span>
                              <strong style={{ color: '#059669' }}>{formatINR(row.consideration_amt)}</strong>
                            </div>
                            {Number(row.marketvalue) > 0 && (
                              <div>
                                <span style={{ color: 'var(--text-muted)', fontSize: '0.7rem' }}>Mkt Val: </span>
                                <strong>{formatINR(row.marketvalue)}</strong>
                              </div>
                            )}
                            {Number(row.stampdutypaid) > 0 && (
                              <div>
                                <span style={{ color: 'var(--text-muted)', fontSize: '0.7rem' }}>Stamp: </span>
                                <span style={{ fontWeight: 600, color: '#d97706' }}>{formatINR(row.stampdutypaid)}</span>
                              </div>
                            )}
                            {Number(row.registrationfees) > 0 && (
                              <div>
                                <span style={{ color: 'var(--text-muted)', fontSize: '0.7rem' }}>Reg Fee: </span>
                                <span>{formatINR(row.registrationfees)}</span>
                              </div>
                            )}
                            {row.source_file && (
                              <button
                                type="button"
                                onClick={() => setOriginalViewerRow(row)}
                                title={`Click to open ${row.source_file} at ${locNote}`}
                                style={{
                                  marginTop: '0.2rem',
                                  textAlign: 'left',
                                  background: 'rgba(59, 130, 246, 0.08)',
                                  border: '1px solid rgba(59, 130, 246, 0.25)',
                                  color: '#1d4ed8',
                                  padding: '0.18rem 0.4rem',
                                  borderRadius: '4px',
                                  fontSize: '0.7rem',
                                  fontWeight: 600,
                                  cursor: 'pointer'
                                }}
                              >
                                📁 {row.source_file}{locNote ? ` (${locNote})` : ''}
                              </button>
                            )}
                          </div>
                        </td>

                        {onDeleteRow && (
                          <td style={{ padding: '0.5rem 0.4rem', textAlign: 'center', verticalAlign: 'top' }}>
                            <button
                              onClick={() => onDeleteRow(row)}
                              title="Delete this row"
                              style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '1rem', opacity: 0.8 }}
                            >
                              🗑️
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  }

                  // Generic Spreadsheet Single-Screen Row (All columns visible without horizontal scrolling)
                  const primaryCols = visibleColumns.length > 6 ? visibleColumns.slice(0, 5) : visibleColumns;
                  const extraCols = visibleColumns.length > 6 ? visibleColumns.slice(5) : [];

                  return (
                    <tr key={idx} style={{ borderBottom: '1px solid var(--border-color)', verticalAlign: 'top' }}>
                      <td style={{ padding: '0.5rem', textAlign: 'center', whiteSpace: 'normal', verticalAlign: 'top' }}>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '0.25rem' }}>#{rowNumber}</div>
                        <button
                          type="button"
                          onClick={() => setViewChoiceRow(row)}
                          className="btn btn-outline"
                          style={{ padding: '0.2rem 0.45rem', fontSize: '0.73rem', borderRadius: '4px' }}
                        >
                          📄 View
                        </button>
                      </td>
                      {hasMatchTier && (
                        <td style={{ padding: '0.5rem', textAlign: 'center', whiteSpace: 'normal', verticalAlign: 'top' }}>
                          {row._matchTier || '—'}
                        </td>
                      )}
                      {primaryCols.map(col => (
                        <td key={col} style={{ padding: '0.5rem', fontSize: '0.82rem', whiteSpace: 'normal', wordBreak: 'break-word', verticalAlign: 'top' }}>
                          {renderCellContent(col, row[col], row)}
                        </td>
                      ))}
                      {extraCols.length > 0 && (
                        <td style={{ padding: '0.5rem', fontSize: '0.76rem', whiteSpace: 'normal', wordBreak: 'break-word', verticalAlign: 'top' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                            {extraCols.map(ec => {
                              const val = row[ec];
                              if (val === undefined || val === null || val === '') return null;
                              return (
                                <div key={ec}>
                                  <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>{ec.replace(/_/g, ' ')}: </span>
                                  <span>{String(val)}</span>
                                </div>
                              );
                            })}
                          </div>
                        </td>
                      )}
                      {onDeleteRow && (
                        <td style={{ padding: '0.5rem 0.4rem', textAlign: 'center', verticalAlign: 'top' }}>
                          <button
                            onClick={() => onDeleteRow(row)}
                            title="Delete this row"
                            style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '1rem', opacity: 0.8 }}
                          >
                            🗑️
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={isPropertyData ? (onDeleteRow ? 8 : 7) : visibleColumns.length + (onDeleteRow ? 3 : 2)} style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                    No matching records found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        /* Wide Raw Columns Table Container with Sticky Header */
        <div style={{ overflowX: 'auto', maxHeight: '520px', border: '1px solid var(--border-color)', borderRadius: '8px' }}>
          <table className="excel-table modern-table" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead style={{ position: 'sticky', top: 0, backgroundColor: 'var(--bg-card)', zIndex: 1, borderBottom: '2px solid var(--border-color)' }}>
              <tr>
                <th style={{ padding: '0.6rem 0.8rem', width: '45px', textAlign: 'center' }}>#</th>
                <th style={{ padding: '0.6rem 0.8rem', width: '90px', textAlign: 'center' }}>Details</th>
                {hasMatchTier && (
                  <th style={{ padding: '0.6rem 0.8rem', width: '135px', textAlign: 'center', fontSize: '0.85rem', fontWeight: '600' }}>
                    Match Precision
                  </th>
                )}
                {visibleColumns.map(col => (
                  <th
                    key={col}
                    onClick={() => handleSort(col)}
                    style={{
                      padding: '0.6rem 0.9rem',
                      cursor: 'pointer',
                      userSelect: 'none',
                      fontWeight: '600',
                      fontSize: '0.85rem',
                      whiteSpace: 'nowrap'
                    }}
                    title="Click to sort"
                  >
                    {col.replace(/_/g, ' ')}
                    <span style={{ fontSize: '0.8rem', color: sortConfig.key === col ? 'var(--primary-color)' : 'var(--text-muted)' }}>
                      {getSortIcon(col)}
                    </span>
                  </th>
                ))}
                {onDeleteRow && (
                  <th style={{ padding: '0.6rem 0.8rem', width: '60px', textAlign: 'center' }}>Del</th>
                )}
              </tr>
            </thead>
            <tbody>
              {paginatedData.length > 0 ? (
                paginatedData.map((row, idx) => {
                  const rowNumber = rowsPerPage === 'All' ? idx + 1 : (activePage - 1) * rowsPerPage + idx + 1;
                  return (
                    <tr key={idx} style={{ borderBottom: '1px solid var(--border-color)', transition: 'background 0.1s ease' }}>
                      <td style={{ padding: '0.5rem 0.8rem', color: 'var(--text-muted)', fontSize: '0.8rem', textAlign: 'center' }}>
                        {rowNumber}
                      </td>
                      <td style={{ padding: '0.5rem 0.8rem', textAlign: 'center', whiteSpace: 'nowrap' }}>
                        <button
                          onClick={() => setViewChoiceRow(row)}
                          className="btn btn-outline"
                          style={{
                            padding: '0.2rem 0.5rem',
                            fontSize: '0.75rem',
                            borderRadius: '4px',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          📄 View
                        </button>
                        {isPropertyData && (row.flat_no || row.society) && (
                          <button
                            onClick={() => setSelectedTimelineDeed(row)}
                            className="btn btn-outline"
                            style={{
                              padding: '0.2rem 0.5rem',
                              fontSize: '0.75rem',
                              borderRadius: '4px',
                              whiteSpace: 'nowrap',
                              marginLeft: '0.35rem',
                              borderColor: '#3b82f6',
                              color: '#2563eb'
                            }}
                            title="View chronological ownership and title history for this unit"
                          >
                            📜 Timeline
                          </button>
                        )}
                      </td>
                      {hasMatchTier && (
                        <td style={{ padding: '0.45rem 0.65rem', textAlign: 'center', whiteSpace: 'nowrap' }}>
                          {row._matchTier === 'EXACT' ? (
                            <span style={{
                              background: 'rgba(34, 197, 94, 0.15)',
                              color: '#15803d',
                              border: '1px solid rgba(34, 197, 94, 0.4)',
                              padding: '0.15rem 0.5rem',
                              borderRadius: '9999px',
                              fontSize: '0.72rem',
                              fontWeight: 700
                            }} title={row._matchReason || '100% Exact Match'}>
                              🎯 Exact ({row._matchScore || 100}%)
                            </span>
                          ) : row._matchTier === 'PHONETIC' ? (
                            <span style={{
                              background: 'rgba(59, 130, 246, 0.15)',
                              color: '#1d4ed8',
                              border: '1px solid rgba(59, 130, 246, 0.4)',
                              padding: '0.15rem 0.5rem',
                              borderRadius: '9999px',
                              fontSize: '0.72rem',
                              fontWeight: 700
                            }} title={row._matchReason || 'Phonetic or Translated Match'}>
                              🔤 Phonetic ({row._matchScore || 85}%)
                            </span>
                          ) : row._matchTier === 'PARTY' ? (
                            <span style={{
                              background: 'rgba(168, 85, 247, 0.15)',
                              color: '#7e22ce',
                              border: '1px solid rgba(168, 85, 247, 0.4)',
                              padding: '0.15rem 0.5rem',
                              borderRadius: '9999px',
                              fontSize: '0.72rem',
                              fontWeight: 700
                            }} title={row._matchReason || 'Party Token Match'}>
                              👥 Party ({row._matchScore || 70}%)
                            </span>
                          ) : (
                            <span style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>—</span>
                          )}
                        </td>
                      )}
                      {visibleColumns.map(col => (
                        <td key={col} style={{ padding: '0.5rem 0.9rem', fontSize: '0.85rem', whiteSpace: 'nowrap' }}>
                          {renderCellContent(col, row[col], row)}
                        </td>
                      ))}
                      {onDeleteRow && (
                        <td style={{ padding: '0.5rem 0.8rem', textAlign: 'center' }}>
                          <button
                            onClick={() => onDeleteRow(row)}
                            title="Delete this row"
                            style={{
                              background: 'none',
                              border: 'none',
                              cursor: 'pointer',
                              fontSize: '1rem',
                              opacity: 0.8
                            }}
                            onMouseOver={(e) => e.currentTarget.style.opacity = '1'}
                            onMouseOut={(e) => e.currentTarget.style.opacity = '0.8'}
                          >
                            🗑️
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={visibleColumns.length + (onDeleteRow ? 3 : 2)} style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                    No matching records found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Bottom Pagination Controls */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '0.5rem',
        marginTop: '0.85rem',
        fontSize: '0.85rem',
        color: 'var(--text-muted)'
      }}>
        <div>
          Showing {totalEntries === 0 ? 0 : (activePage - 1) * (rowsPerPage === 'All' ? 0 : rowsPerPage) + 1} to{' '}
          {rowsPerPage === 'All' ? totalEntries : Math.min(activePage * rowsPerPage, totalEntries)} of {totalEntries} entries
        </div>

        {totalPages > 1 && (
          <div style={{ display: 'flex', gap: '5px', alignItems: 'center' }}>
            <button
              className="btn btn-outline"
              disabled={activePage === 1}
              onClick={() => setCurrentPage(1)}
              style={{ padding: '0.25rem 0.5rem', fontSize: '0.8rem' }}
            >
              « First
            </button>
            <button
              className="btn btn-outline"
              disabled={activePage === 1}
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              style={{ padding: '0.25rem 0.5rem', fontSize: '0.8rem' }}
            >
              ‹ Prev
            </button>
            <span style={{ padding: '0.25rem 0.5rem', fontWeight: 'bold', color: 'var(--text-main)' }}>
              Page {activePage} of {totalPages}
            </span>
            <button
              className="btn btn-outline"
              disabled={activePage === totalPages}
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              style={{ padding: '0.25rem 0.5rem', fontSize: '0.8rem' }}
            >
              Next ›
            </button>
            <button
              className="btn btn-outline"
              disabled={activePage === totalPages}
              onClick={() => setCurrentPage(totalPages)}
              style={{ padding: '0.25rem 0.5rem', fontSize: '0.8rem' }}
            >
              Last »
            </button>
          </div>
        )}
      </div>

      {/* Two-Option Chooser under View: Software Details vs Original File */}
      {viewChoiceRow && (
        <ViewChoiceModal
          row={viewChoiceRow}
          onViewSoftware={() => {
            const target = viewChoiceRow;
            setViewChoiceRow(null);
            setSelectedDeed(target);
          }}
          onOpenOriginal={() => {
            const target = viewChoiceRow;
            setViewChoiceRow(null);
            setOriginalViewerRow(target);
          }}
          onClose={() => setViewChoiceRow(null)}
        />
      )}

      {/* Digital Index-II Deed Card Modal */}
      {selectedDeed && (
        <DeedDetailModal
          deed={selectedDeed}
          onClose={() => setSelectedDeed(null)}
          onOpenOriginal={(row) => setOriginalViewerRow(row)}
        />
      )}

      {/* Original Uploaded File Viewer (Exact Sheet/Page, Column & Row/Line) */}
      {originalViewerRow && (
        <OriginalFileViewerModal
          record={originalViewerRow}
          dataset={fullDataset}
          highlightTokens={activeHighlightTokens}
          onClose={() => setOriginalViewerRow(null)}
        />
      )}

      {/* Property Transaction Timeline & Chain-of-Title Modal */}
      {selectedTimelineDeed && (
        <PropertyTimelineModal
          deed={selectedTimelineDeed}
          dataset={fullDataset}
          onClose={() => setSelectedTimelineDeed(null)}
        />
      )}

      {/* Unified Person Profile Modal (All info for a selected person across all files) */}
      {selectedPersonName && (
        <PersonProfileModal
          personName={selectedPersonName}
          dataset={fullDataset}
          onClose={() => setSelectedPersonName(null)}
          onExportExcel={onExportExcel}
          onExportCSV={onExportCSV}
        />
      )}
    </div>
  );
};

export default React.memo(DataTable);
