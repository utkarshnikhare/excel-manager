import React, { useState, useEffect, useRef } from 'react';
import './App.css'; 
import Header from './components/Header';
import FileUpload from './components/FileUpload';
import SearchPanel from './components/SearchPanel';
import DataTable from './components/DataTable';
import ErrorBoundary from './components/ErrorBoundary';
import { hashRecord, canonicalRecordHash, warmSearchIndex } from './utils/searchLogic';
import { enrichRow } from './utils/propertyParser';
import { saveWorkspace, loadWorkspace, clearWorkspace } from './utils/workspaceStorage';
import { useModalFocus } from './utils/useModalFocus';
import { clearOriginalFiles } from './utils/originalFileRegistry';

function AddFilesModal({ onClose, onDataParsed }) {
  const modalRef = useRef(null);
  const closeBtnRef = useRef(null);
  useModalFocus({ modalRef, onClose, initialFocusRef: closeBtnRef });

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.65)',
        backdropFilter: 'blur(3px)',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        zIndex: 9998,
        padding: '1rem'
      }}
    >
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label="Add More Files to Workspace"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        style={{
          outline: 'none',
          background: 'var(--bg-card)',
          borderRadius: '14px',
          width: '100%',
          maxWidth: '760px',
          maxHeight: '90vh',
          overflowY: 'auto',
          border: '1px solid var(--border-color)',
          boxShadow: '0 20px 40px rgba(0,0,0,0.28)',
          padding: '1.25rem',
          position: 'relative'
        }}
      >
        <button
          ref={closeBtnRef}
          type="button"
          onClick={onClose}
          aria-label="Close Add Files Modal"
          title="Close Modal (Esc)"
          style={{
            position: 'absolute',
            top: '1rem',
            right: '1rem',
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
        <FileUpload onDataParsed={onDataParsed} isAppendMode />
      </div>
    </div>
  );
}

function App() {
  const [masterData, setMasterData] = useState(null);
  const [fileMeta, setFileMeta] = useState(null); // { workbook, sheetNames, activeSheet, fileName, uploadedFileNames }
  const [stagedData, setStagedData] = useState([]);
  const [isDone, setIsDone] = useState(false); 
  const [theme, setTheme] = useState('light'); 
  const [viewMode, setViewMode] = useState('search'); // 'search' or 'explore'
  const [savedWorkspacePrompt, setSavedWorkspacePrompt] = useState(null);
  const [isSavingWorkspace, setIsSavingWorkspace] = useState(false);
  const [saveToast, setSaveToast] = useState('');
  const [showAddFilesModal, setShowAddFilesModal] = useState(false);
  const [uploadToast, setUploadToast] = useState('');
  const [showScanReport, setShowScanReport] = useState(false);

  // Check for saved workspace in browser IndexedDB on mount
  useEffect(() => {
    async function checkSavedWorkspace() {
      try {
        const saved = await loadWorkspace();
        if (saved && saved.masterData && saved.masterData.length > 0) {
          setSavedWorkspacePrompt(saved);
        }
      } catch (err) {
        console.warn('Could not inspect saved workspace:', err);
      }
    }
    checkSavedWorkspace();
  }, []);

  // Debounced auto-save to IndexedDB whenever masterData or stagedData updates (surfaces quota errors visibly)
  useEffect(() => {
    if (!masterData || masterData.length === 0) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const ok = await saveWorkspace({
          masterData,
          fileMeta,
          stagedData
        });
        if (!cancelled && !ok) {
          setSaveToast('⚠️ Storage restricted / quota full');
          setTimeout(() => setSaveToast(''), 4000);
        }
      } catch (err) {
        console.warn('Auto-save error:', err);
        if (!cancelled) {
          setSaveToast('⚠️ Storage restricted / quota full');
          setTimeout(() => setSaveToast(''), 4000);
        }
      }
    }, 2000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [masterData, fileMeta, stagedData]);

  const handleRestoreWorkspace = () => {
    if (!savedWorkspacePrompt) return;
    setMasterData(savedWorkspacePrompt.masterData);
    setFileMeta(savedWorkspacePrompt.fileMeta);
    setStagedData(savedWorkspacePrompt.stagedData || []);
    setIsDone(false);
    setSavedWorkspacePrompt(null);
    if (savedWorkspacePrompt.masterData.length > 0) {
      setTimeout(() => warmSearchIndex(savedWorkspacePrompt.masterData), 50);
    }
  };

  const handleDiscardSavedWorkspace = async () => {
    await clearWorkspace();
    setSavedWorkspacePrompt(null);
  };

  const handleManualSave = async () => {
    if (!masterData || masterData.length === 0) return;
    setIsSavingWorkspace(true);
    try {
      const success = await saveWorkspace({ masterData, fileMeta, stagedData });
      if (success) {
        setSaveToast('✓ Session saved');
        setTimeout(() => setSaveToast(''), 3000);
      } else {
        setSaveToast('⚠️ Storage restricted / quota full');
        setTimeout(() => setSaveToast(''), 4000);
      }
    } catch {
      setSaveToast('⚠️ Storage restricted / quota full');
      setTimeout(() => setSaveToast(''), 4000);
    } finally {
      setIsSavingWorkspace(false);
    }
  };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const toggleTheme = () => setTheme(prev => prev === 'light' ? 'dark' : 'light');

  const handleDataParsed = (parsedInfo) => {
    let enriched = [];
    if (parsedInfo && parsedInfo.data) {
      // Avoid duplicate regex enrichment when FileUpload already enriched every row
      enriched = parsedInfo.data.map(r => (r && r._isEnriched ? r : enrichRow(r)));
      const initialNames = parsedInfo.uploadedFileNames || Array.from(new Set(enriched.map(r => r.source_file).filter(Boolean)));
      setMasterData(enriched);
      setFileMeta({
        workbook: parsedInfo.workbook,
        sheetNames: parsedInfo.sheetNames || [],
        activeSheet: parsedInfo.activeSheet || '',
        fileName: parsedInfo.fileName || 'Spreadsheet.xlsx',
        uploadedFileNames: initialNames,
        importSummary: parsedInfo.importSummary || null
      });
    } else if (Array.isArray(parsedInfo)) {
      enriched = parsedInfo.map(r => (r && r._isEnriched ? r : enrichRow(r)));
      setMasterData(enriched);
      setFileMeta(null);
    }
    setStagedData([]);
    setIsDone(false);

    // Pre-warm the search cache in background for instant keystroke searches
    if (enriched.length > 0) {
      setTimeout(() => {
        warmSearchIndex(enriched);
      }, 50);
    }
  };

  const handleAppendDataParsed = (parsedInfo) => {
    const incomingRaw = parsedInfo?.data ? parsedInfo.data : (Array.isArray(parsedInfo) ? parsedInfo : []);
    const incomingEnriched = incomingRaw.map(r => (r && r._isEnriched ? r : enrichRow(r)));
    if (incomingEnriched.length === 0) {
      setShowAddFilesModal(false);
      return;
    }

    const existing = Array.isArray(masterData) ? masterData : [];
    const seen = new Set(existing.map(r => `${r.source_file || ''}::${canonicalRecordHash(r)}`));
    const newlyAdded = [];
    for (let i = 0; i < incomingEnriched.length; i++) {
      const row = incomingEnriched[i];
      const key = `${row.source_file || ''}::${canonicalRecordHash(row)}`;
      if (!seen.has(key)) {
        seen.add(key);
        newlyAdded.push(row);
      }
    }

    const mergedData = [...existing, ...newlyAdded];
    const existingNames = fileMeta?.uploadedFileNames || Array.from(new Set(existing.map(r => r.source_file).filter(Boolean)));
    const addedNames = parsedInfo?.uploadedFileNames || Array.from(new Set(incomingEnriched.map(r => r.source_file).filter(Boolean)));
    const allFileNames = Array.from(new Set([...existingNames, ...addedNames]));
    const mergedSheets = Array.from(new Set([...(fileMeta?.sheetNames || []), ...(parsedInfo?.sheetNames || [])]));
    const existingFilesSummary = fileMeta?.importSummary?.files || [];
    const addedFilesSummary = parsedInfo?.importSummary?.files || [];
    const combinedFilesSummary = [...existingFilesSummary, ...addedFilesSummary];

    setMasterData(mergedData);
    setFileMeta({
      workbook: null,
      sheetNames: mergedSheets,
      activeSheet: fileMeta?.activeSheet || mergedSheets[0] || 'Consolidated_Records',
      uploadedFileNames: allFileNames,
      fileName: allFileNames.length === 1
        ? allFileNames[0]
        : `${allFileNames.length} Merged Files (${mergedData.length.toLocaleString()} rows)`,
      importSummary: combinedFilesSummary.length > 0 ? {
        total: combinedFilesSummary.length,
        success: combinedFilesSummary.filter(f => f.status === 'SUCCESS').length,
        warning: combinedFilesSummary.filter(f => f.status === 'WARNING').length,
        failed: combinedFilesSummary.filter(f => f.status === 'FAILED').length,
        cancelled: combinedFilesSummary.filter(f => f.status === 'CANCELLED').length,
        uncertainRows: combinedFilesSummary.reduce((sum, f) => sum + (f.uncertainCount || 0), 0),
        files: combinedFilesSummary
      } : fileMeta?.importSummary || null
    });
    setShowAddFilesModal(false);
    setUploadToast(`✓ Added ${newlyAdded.length.toLocaleString()} new record${newlyAdded.length === 1 ? '' : 's'}`);
    setTimeout(() => setUploadToast(''), 4000);

    if (mergedData.length > 0) {
      setTimeout(() => {
        warmSearchIndex(mergedData);
      }, 50);
    }
  };

  const handleSheetChange = async (newSheetName) => {
    if (!fileMeta || !fileMeta.workbook) return;
    
    if (stagedData.length > 0) {
      const confirmSwitch = window.confirm("Switching sheets will reset your current search workspace. Continue?");
      if (!confirmSwitch) return;
    }

    const worksheet = fileMeta.workbook.Sheets[newSheetName];
    if (!worksheet) return;

    const XLSX = await import('xlsx');
    const jsonData = XLSX.utils.sheet_to_json(worksheet, { defval: "" });
    const enriched = jsonData.map(r => enrichRow(r));
    setMasterData(enriched);
    setFileMeta(prev => ({ ...prev, activeSheet: newSheetName }));
    setStagedData([]);
    setIsDone(false);
    setTimeout(() => warmSearchIndex(enriched), 50);
  };

  // Robust set operations with deterministic key-sorted hashing
  const handleProcessResults = (action, newResults) => {
    if (action === 'INITIAL_ADD' || action === 'OVERWRITE') {
      const map = new Map();
      newResults.forEach(row => {
        const h = hashRecord(row);
        if (!map.has(h)) map.set(h, row);
      });
      setStagedData(Array.from(map.values()));
      
    } else if (action === 'APPEND') {
      setStagedData(prevData => {
        const map = new Map();
        prevData.forEach(row => map.set(hashRecord(row), row));
        newResults.forEach(row => {
          const h = hashRecord(row);
          if (!map.has(h)) map.set(h, row);
        });
        return Array.from(map.values());
      });
      
    } else if (action === 'RETAIN') {
      setStagedData(prevData => {
        const prevSet = new Set(prevData.map(hashRecord));
        const common = newResults.filter(row => prevSet.has(hashRecord(row)));
        const map = new Map();
        common.forEach(row => {
          const h = hashRecord(row);
          if (!map.has(h)) map.set(h, row);
        });
        return Array.from(map.values());
      });
    }
  };

  const handleDeleteRow = (rowToDelete) => {
    const targetHash = hashRecord(rowToDelete);
    setStagedData(prev => prev.filter(r => hashRecord(r) !== targetHash));
  };

  const handleClearStaged = () => {
    if (window.confirm("Are you sure you want to clear all records from the temporary workspace?")) {
      setStagedData([]);
    }
  };

  const getExportFilename = (extension, customBaseName = null) => {
    const rawBase = customBaseName || (fileMeta?.fileName || 'Spreadsheet').replace(/\.[^/.]+$/, "");
    const baseName = String(rawBase).replace(/[\\/?*\[\]:]/g, '_');
    const dateStr = new Date().toISOString().slice(0, 10);
    return `Export_${baseName}_${dateStr}.${extension}`;
  };

  // Prevent Spreadsheet Formula Injection (CWE-1236):
  // Neutralizes formula triggers (=, +, -, @, \t, \r) for non-numeric strings to safeguard users opening files in Excel
  const sanitizeExportValue = (val) => {
    if (val === null || val === undefined) return '';
    if (typeof val === 'number') return val;
    const str = String(val);
    if (str === '') return '';
    
    // If it's a signed or plain decimal/integer, convert to genuine numeric (prevents string '-' formula trigger in Excel)
    if (/^[+\-]?\d+(\.\d+)?$/.test(str) && !/^[+\-]?0\d+/.test(str)) {
      return Number(str);
    }

    // Preserve leading-zero numeric strings as plain text strings (e.g. "00123", "09820011223")
    if (/^\s*0\d+/.test(str) && !isNaN(Number(str))) {
      return str;
    }

    const trimmed = str.replace(/^[\s\uFEFF\xA0]+/, '');
    if (/^[=+\-@\t\r\n|%]/.test(trimmed)) {
      return `'${str}`;
    }
    return str;
  };

  const exportDatasetToExcel = async (exportData, customBaseName = null) => {
    if (!exportData || exportData.length === 0) {
      alert('No records available to export. Please load files or perform a search.');
      return;
    }
    try {
      const XLSX = await import('xlsx');
      // Clean rows: remove all internal metadata properties starting with '_' and sanitize formula triggers
      const cleanRows = exportData.map(row => {
        const cleanObj = {};
        const keys = Object.keys(row);
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          if (!k.startsWith('_')) {
            const safeKey = sanitizeExportValue(k);
            cleanObj[safeKey] = sanitizeExportValue(row[k]);
          }
        }
        return cleanObj;
      });

      const worksheet = XLSX.utils.json_to_sheet(cleanRows, { cellDates: false });
      const workbook = XLSX.utils.book_new();

      // Excel sheet name limit: max 31 characters, no invalid chars: \ / ? * [ ] :
      let rawSheetName = customBaseName || fileMeta?.activeSheet || "Filtered Data";
      const sanitizedSheetName = String(rawSheetName)
        .replace(/[\\/?*\[\]:]/g, '_')
        .slice(0, 31) || "Sheet1";

      XLSX.utils.book_append_sheet(workbook, worksheet, sanitizedSheetName);
      XLSX.writeFile(workbook, getExportFilename('xlsx', customBaseName));
    } catch (err) {
      console.error('Failed to export Excel:', err);
      alert('Failed to generate Excel file: ' + err.message);
    }
  };

  const handleExportExcel = async () => {
    const exportData = stagedData.length > 0 ? stagedData : masterData;
    await exportDatasetToExcel(exportData);
  };

  const exportDatasetToCSV = (exportData, customBaseName = null) => {
    if (!exportData || exportData.length === 0) {
      alert('No records available to export. Please load files or perform a search.');
      return;
    }
    
    // Collect union of all non-internal headers across heterogeneous uploaded files
    const headerSet = new Set();
    for (let i = 0; i < exportData.length; i++) {
      const keys = Object.keys(exportData[i]);
      for (let j = 0; j < keys.length; j++) {
        if (!keys[j].startsWith('_')) headerSet.add(keys[j]);
      }
    }
    const rawHeaders = Array.from(headerSet);

    // Pure high-speed CSV generator with UTF-8 BOM and formula sanitization
    const rows = [rawHeaders.map(h => `"${String(sanitizeExportValue(h)).replace(/"/g, '""')}"`).join(',')];
    const headers = rawHeaders;
    for (let i = 0; i < exportData.length; i++) {
      const row = exportData[i];
      const line = headers.map(h => {
        const val = sanitizeExportValue(row[h]);
        return `"${String(val).replace(/"/g, '""')}"`;
      });
      rows.push(line.join(','));
    }
    const csvContent = '\uFEFF' + rows.join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", getExportFilename('csv', customBaseName));
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExportCSV = () => {
    const exportData = stagedData.length > 0 ? stagedData : masterData;
    exportDatasetToCSV(exportData);
  };

  return (
    <div className="app-layout">
      <Header 
        theme={theme} 
        toggleTheme={toggleTheme} 
        hasData={!!masterData}
        onGoHome={() => { clearOriginalFiles(); setMasterData(null); setFileMeta(null); }}
      />

      <main className="main-content">
        <ErrorBoundary>
        {!masterData ? (
          <div style={{ maxWidth: '850px', margin: '3rem auto', display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            {savedWorkspacePrompt && (
              <div className="card" style={{
                padding: '1.25rem 1.5rem',
                background: 'rgba(59, 130, 246, 0.08)',
                border: '1px solid #3b82f6',
                borderRadius: '12px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '1rem'
              }}>
                <div>
                  <div style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span>💾</span> Restore Previous Workspace Session?
                  </div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
                    Found <strong>{savedWorkspacePrompt.recordCount?.toLocaleString() || savedWorkspacePrompt.masterData?.length || 0}</strong> records from <em>"{savedWorkspacePrompt.fileName}"</em> (Auto-saved on {new Date(savedWorkspacePrompt.savedAt).toLocaleDateString()} at {new Date(savedWorkspacePrompt.savedAt).toLocaleTimeString()}).
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '0.65rem' }}>
                  <button
                    className="btn btn-primary"
                    style={{ fontSize: '0.85rem', padding: '0.45rem 1rem' }}
                    onClick={handleRestoreWorkspace}
                  >
                    ⚡ Restore Session
                  </button>
                  <button
                    className="btn btn-outline"
                    style={{ fontSize: '0.85rem', padding: '0.45rem 1rem', color: '#ef4444', borderColor: '#ef4444' }}
                    onClick={handleDiscardSavedWorkspace}
                  >
                    ✕ Discard
                  </button>
                </div>
              </div>
            )}
            <div className="card">
              <FileUpload onDataParsed={handleDataParsed} />
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            
            {/* Top status bar with file info, Sheet Selector, and Mode Tabs */}
            <div className="top-status-bar" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>File: </span>
                  <strong style={{ color: 'var(--text-main)' }}>{fileMeta?.fileName || 'Spreadsheet'}</strong>
                </div>

                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Total Records: </span>
                  <strong style={{ color: '#3b82f6', fontWeight: 800 }}>{masterData.length.toLocaleString()} rows</strong>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => setShowAddFilesModal(true)}
                    style={{
                      padding: '0.35rem 0.75rem',
                      borderRadius: '6px',
                      border: '1px solid #10b981',
                      background: 'rgba(16, 185, 129, 0.1)',
                      color: '#059669',
                      fontSize: '0.82rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.35rem'
                    }}
                    title="Upload additional files and append them into your current searchable workspace"
                  >
                    <span>➕</span> Add More Files
                  </button>
                  {uploadToast && (
                    <span style={{
                      fontSize: '0.78rem',
                      color: '#16a34a',
                      fontWeight: 700
                    }}>
                      {uploadToast}
                    </span>
                  )}

                  <button
                    onClick={handleManualSave}
                    disabled={isSavingWorkspace}
                    style={{
                      padding: '0.35rem 0.75rem',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)',
                      background: 'var(--bg-card)',
                      color: 'var(--text-main)',
                      fontSize: '0.82rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.35rem'
                    }}
                    title="Manually save current workspace and staged records to browser IndexedDB"
                  >
                    <span>💾</span> {isSavingWorkspace ? 'Saving...' : 'Save Session'}
                  </button>
                  {saveToast && (
                    <span style={{
                      fontSize: '0.78rem',
                      color: saveToast.includes('⚠️') ? '#dc2626' : '#16a34a',
                      fontWeight: 700
                    }}>
                      {saveToast}
                    </span>
                  )}
                </div>

                {fileMeta && fileMeta.sheetNames.length > 1 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <span style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>Sheet:</span>
                    <select
                      value={fileMeta.activeSheet}
                      onChange={(e) => handleSheetChange(e.target.value)}
                      style={{
                        padding: '0.35rem 0.65rem',
                        borderRadius: '6px',
                        border: '1px solid var(--border-color)',
                        background: 'var(--bg-card)',
                        color: 'var(--text-main)',
                        fontWeight: '600',
                        cursor: 'pointer'
                      }}
                    >
                      {fileMeta.sheetNames.map((sheet, idx) => (
                        <option key={idx} value={sheet}>{sheet}</option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* View Mode Toggle: Search vs Explore Full Table */}
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                <div style={{
                  display: 'inline-flex',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  padding: '3px'
                }}>
                  <button
                    onClick={() => setViewMode('search')}
                    style={{
                      padding: '0.35rem 0.75rem',
                      borderRadius: '6px',
                      border: 'none',
                      background: viewMode === 'search' ? '#3b82f6' : 'transparent',
                      color: viewMode === 'search' ? '#ffffff' : 'var(--text-muted)',
                      fontWeight: 600,
                      fontSize: '0.85rem',
                      cursor: 'pointer'
                    }}
                  >
                    🔍 Multi-Filter Search
                  </button>
                  <button
                    onClick={() => setViewMode('explore')}
                    style={{
                      padding: '0.35rem 0.75rem',
                      borderRadius: '6px',
                      border: 'none',
                      background: viewMode === 'explore' ? '#3b82f6' : 'transparent',
                      color: viewMode === 'explore' ? '#ffffff' : 'var(--text-muted)',
                      fontWeight: 600,
                      fontSize: '0.85rem',
                      cursor: 'pointer'
                    }}
                  >
                    📋 Explore Full Table ({masterData.length})
                  </button>
                </div>

                <button 
                  className="btn btn-outline" 
                  onClick={() => { clearOriginalFiles(); setMasterData(null); setFileMeta(null); setShowScanReport(false); }}
                  style={{ 
                    fontSize: '0.85rem', 
                    padding: '0.35rem 0.85rem',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.35rem',
                    fontWeight: 600,
                    color: '#3b82f6',
                    borderColor: '#3b82f6',
                    background: 'rgba(59, 130, 246, 0.08)'
                  }}
                  title="Go back to the upload screen or load another spreadsheet"
                >
                  ⬅ Back to Upload
                </button>
              </div>
            </div>

            {/* File Ingestion Audit & Scan Verification Banner (Item 3) */}
            {fileMeta?.importSummary?.files?.length > 0 && (
              <div
                data-testid="scan-verification-banner"
                style={{
                  background: fileMeta.importSummary.failed > 0 || fileMeta.importSummary.warning > 0
                    ? 'rgba(245, 158, 11, 0.08)'
                    : 'rgba(16, 185, 129, 0.07)',
                  border: `1px solid ${fileMeta.importSummary.failed > 0 ? '#ef4444' : fileMeta.importSummary.warning > 0 ? '#f59e0b' : 'rgba(16, 185, 129, 0.35)'}`,
                  borderRadius: '10px',
                  padding: '0.65rem 1rem',
                  fontSize: '0.82rem'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.6rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 700, color: 'var(--text-main)' }}>
                      🛡️ Scan Verification Report:
                    </span>
                    <span style={{ color: '#059669', fontWeight: 700 }}>
                      ✓ {fileMeta.importSummary.success}/{fileMeta.importSummary.total} files complete
                    </span>
                    {fileMeta.importSummary.warning > 0 && (
                      <span style={{ color: '#b45309', fontWeight: 700 }}>
                        ⚠️ {fileMeta.importSummary.warning} partial/warning
                      </span>
                    )}
                    {fileMeta.importSummary.failed > 0 && (
                      <span style={{ color: '#dc2626', fontWeight: 700 }}>
                        ❌ {fileMeta.importSummary.failed} failed
                      </span>
                    )}
                    {fileMeta.importSummary.uncertainRows > 0 && (
                      <span style={{ color: '#9333ea', fontWeight: 700 }}>
                        🔍 {fileMeta.importSummary.uncertainRows} uncertain OCR field row(s) flagged
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowScanReport(prev => !prev)}
                    style={{
                      background: 'var(--bg-card)',
                      border: '1px solid var(--border-color)',
                      borderRadius: '6px',
                      padding: '0.25rem 0.65rem',
                      fontSize: '0.76rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      color: 'var(--text-main)'
                    }}
                  >
                    {showScanReport ? '▲ Hide File Details' : `📋 Inspect ${fileMeta.importSummary.files.length} File(s)`}
                  </button>
                </div>

                {showScanReport && (
                  <div style={{ marginTop: '0.75rem', borderTop: '1px solid var(--border-color)', paddingTop: '0.65rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                    {fileMeta.importSummary.files.map((fs, idx) => (
                      <div key={idx} style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '0.5rem',
                        background: 'var(--bg-card)',
                        padding: '0.4rem 0.65rem',
                        borderRadius: '6px',
                        border: '1px solid var(--border-color)',
                        fontSize: '0.78rem'
                      }}>
                        <span style={{ fontWeight: 700, color: 'var(--text-main)' }}>
                          {fs.status === 'SUCCESS' ? '✅' : fs.status === 'WARNING' ? '⚠️' : fs.status === 'CANCELLED' ? '🛑' : '❌'} {fs.name}
                        </span>
                        <span style={{ color: 'var(--text-muted)' }}>
                          <strong>{fs.count.toLocaleString()}</strong> rows • {fs.note}
                          {fs.uncertainCount > 0 ? ` • ${fs.uncertainCount} uncertain` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {viewMode === 'explore' ? (
              /* Direct Table Explorer for all records */
              <div className="card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <div>
                    <h3 style={{ margin: 0 }}>
                      All Registered Property Deeds ({masterData.length} Records)
                    </h3>
                    <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                      Click any deed's <strong>Doc #</strong> or <strong>📄 View</strong> button to inspect the full Index-II deed card.
                    </p>
                  </div>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <button className="btn btn-primary" onClick={handleExportExcel} style={{ fontSize: '0.85rem' }}>
                      📥 Download Excel
                    </button>
                    <button className="btn btn-outline" onClick={handleExportCSV} style={{ fontSize: '0.85rem' }}>
                      📄 Download CSV
                    </button>
                  </div>
                </div>
                <DataTable
                  data={masterData}
                  allData={masterData}
                  onExportExcel={exportDatasetToExcel}
                  onExportCSV={exportDatasetToCSV}
                />
              </div>
            ) : (
              /* Search & Staging Workflow */
              !isDone ? (
                <>
                  <SearchPanel 
                    masterData={masterData} 
                    stagedData={stagedData}
                    onProcessResults={handleProcessResults}
                    onDone={() => setIsDone(true)}
                    onExportExcel={exportDatasetToExcel}
                    onExportCSV={exportDatasetToCSV}
                  />

                  {stagedData.length > 0 && (
                    <div className="card">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                        <h3 style={{ margin: 0 }}>Current Workspace ({stagedData.length} Unique Records)</h3>
                        <button 
                          className="btn btn-outline" 
                          onClick={handleClearStaged}
                          style={{ color: '#ef4444', borderColor: '#ef4444', fontSize: '0.85rem' }}
                        >
                          🗑️ Clear All
                        </button>
                      </div>
                      <DataTable
                        data={stagedData}
                        allData={masterData}
                        onDeleteRow={handleDeleteRow}
                        onExportExcel={exportDatasetToExcel}
                        onExportCSV={exportDatasetToCSV}
                      />
                    </div>
                  )}
                </>
              ) : (
                <div className="prompt-box alert-info" style={{ flexDirection: 'column', alignItems: 'flex-start', padding: '2rem' }}>
                  <h2>🏁 WORKFLOW COMPLETED</h2>
                  <p>You have compiled <strong>{stagedData.length}</strong> unique records ready for export.</p>
                  <div style={{ marginTop: '1.5rem', display: 'flex', flexWrap: 'wrap', gap: '1rem' }}>
                    <button className="btn btn-primary" onClick={handleExportExcel} disabled={stagedData.length === 0}>
                      📥 Download Excel (.xlsx)
                    </button>
                    <button className="btn btn-outline" onClick={handleExportCSV} disabled={stagedData.length === 0}>
                      📄 Download CSV (.csv)
                    </button>
                    <button className="btn btn-outline" onClick={() => setIsDone(false)}>
                      ⬅ Back to Search
                    </button>
                  </div>
                </div>
              )
            )}
          </div>
        )}
        </ErrorBoundary>
      </main>

      {showAddFilesModal && (
        <AddFilesModal
          onClose={() => setShowAddFilesModal(false)}
          onDataParsed={handleAppendDataParsed}
        />
      )}
    </div>
  );
}

export default App;
