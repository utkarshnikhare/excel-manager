import React, { useState, useRef } from 'react';
import { parsePdfBuffer } from '../utils/pdfParser';
import { parseImageFile } from '../utils/imageParser';
import { canonicalRecordHash } from '../utils/searchLogic';
import { registerOriginalFile } from '../utils/originalFileRegistry';
import { propagateMergedCells, detectHeaderRow, normalizeRowData, extractWorksheetRecords } from '../utils/spreadsheetParser';
import { parseSpreadsheetOffThread } from '../utils/workerClient';
import PasswordPromptModal from './PasswordPromptModal';

export { propagateMergedCells, detectHeaderRow, normalizeRowData, extractWorksheetRecords };

const FileUpload = ({ onDataParsed, isAppendMode = false }) => {
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0, percent: 0, records: 0, currentFileName: '', detail: '' });
  const [encryptedModalState, setEncryptedModalState] = useState(null);
  const abortControllerRef = useRef(null);

  // Fast decoder for single file buffer (supports UTF-16LE, UTF-8 with or without BOM, binary xlsx/xls, and HTML exports)
  const parseBufferToWorkbook = (XLSX, arrayBuffer, fileName, password = null) => {
    const data = new Uint8Array(arrayBuffer);
    const isCsv = typeof fileName === 'string' && fileName.toLowerCase().endsWith('.csv');
    const isTextFormat = typeof fileName === 'string' && /\.(csv|tsv|txt)$/i.test(fileName);
    const readOpts = { cellDates: false, ...(isCsv ? { raw: true } : {}) };

    // If password provided, decrypt directly
    if (password) {
      return XLSX.read(data, { type: 'array', password, ...readOpts });
    }

    // Strategy 1: UTF-16LE BOM (0xFF 0xFE) - standard for Maharashtra IGR exports
    if (data.length >= 2 && data[0] === 0xFF && data[1] === 0xFE) {
      try {
        const textDecoder = new TextDecoder('utf-16le');
        const text = textDecoder.decode(data);
        return XLSX.read(text, { type: 'string', ...readOpts });
      } catch {
        // Fall through to binary decoder
      }
    }

    // Strategy 2: UTF-8 BOM (0xEF 0xBB 0xBF) or BOM-less valid UTF-8 text spreadsheets (.csv / .tsv / .txt)
    if (data.length >= 3 && data[0] === 0xEF && data[1] === 0xBB && data[2] === 0xBF) {
      try {
        const textDecoder = new TextDecoder('utf-8');
        const text = textDecoder.decode(data);
        return XLSX.read(text, { type: 'string', ...readOpts });
      } catch {
        // Fall through to binary decoder
      }
    } else if (isTextFormat) {
      try {
        const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
        const text = utf8Decoder.decode(data);
        return XLSX.read(text, { type: 'string', ...readOpts });
      } catch {
        // Legacy non-UTF-8 text encoding: fall through to default SheetJS array reader
      }
    }

    // Strategy 3: Standard Binary XLSX / XLS array
    try {
      return XLSX.read(data, { type: 'array', ...readOpts });
    } catch (binaryErr) {
      // Check for password/encryption error
      const msg = String(binaryErr?.message || '').toLowerCase();
      if (msg.includes('password') || msg.includes('encrypt') || msg.includes('protected')) {
        throw binaryErr;
      }
      // Strategy 4: Fallback UTF-8 String (HTML-table-based .xls)
      const textDecoder = new TextDecoder('utf-8');
      const text = textDecoder.decode(data);
      return XLSX.read(text, { type: 'string', ...readOpts });
    }
  };

  const isEncryptedError = (err) => {
    const msg = String(err?.message || '').toLowerCase();
    return msg.includes('password') || msg.includes('encrypt') || msg.includes('protected');
  };

  const handleCancelProcessing = (e) => {
    if (e) e.stopPropagation();
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
  };

  // High-Capacity Multi-File Ingestion Pipeline (Handles 50+ files smoothly)
  const processFiles = async (fileList) => {
    setError('');
    if (!fileList || fileList.length === 0) return;

    const files = Array.from(fileList);
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsLoading(true);
    setProgress({ current: 0, total: files.length, percent: 0, records: 0, currentFileName: '', detail: '' });

    try {
      let cachedXlsx = null;
      const getXlsx = async () => {
        if (!cachedXlsx) cachedXlsx = await import('xlsx');
        return cachedXlsx;
      };
      let combinedData = [];
      const seenRecords = new Set();
      const sheetNames = [];
      const fileSummary = [];

      for (let i = 0; i < files.length; i++) {
        if (controller.signal.aborted) {
          fileSummary.push({
            name: files[i].name,
            status: 'CANCELLED',
            count: 0,
            uncertainCount: 0,
            note: 'Cancelled by user'
          });
          continue;
        }

        const file = files[i];
        const lowerName = file.name.toLowerCase();

        setProgress({
          current: i + 1,
          total: files.length,
          percent: Math.round(((i + 1) / files.length) * 100),
          records: combinedData.length,
          currentFileName: file.name,
          detail: ''
        });

        // Yield execution to browser render loop so UI progress updates silky smooth
        await new Promise(resolve => setTimeout(resolve, 5));

        const buffer = await file.arrayBuffer();

        // -------------------------------------------------------------
        // Ingest PDFs (Index-II government deeds & general PDFs)
        // -------------------------------------------------------------
        if (lowerName.endsWith('.pdf')) {
          try {
            registerOriginalFile(file.name, { file, kind: 'pdf' });
            const pdfRows = await parsePdfBuffer(buffer, file.name, {
              signal: controller.signal,
              onProgress: (info) => {
                setProgress(prev => ({ ...prev, detail: info?.detail || '' }));
              }
            });
            const isWarn = pdfRows.some(r => r._isWarning || r._extractionStatus === 'FAILED');
            const uncertainCount = pdfRows.filter(
              r => r._extractionCertainty === 'UNCERTAIN' || r._isLowConfidenceOcr
            ).length;
            const pagesTotal = pdfRows[0]?._pageCount || 1;
            const pagesScanned = pdfRows[0]?._pagesScanned || pagesTotal;

            for (let r = 0; r < pdfRows.length; r++) {
              combinedData.push(pdfRows[r]);
            }
            if (!sheetNames.includes('PDF_Deeds')) sheetNames.push('PDF_Deeds');
            fileSummary.push({
              name: file.name,
              status: isWarn ? 'WARNING' : 'SUCCESS',
              count: pdfRows.length,
              pagesTotal,
              pagesScanned,
              uncertainCount,
              note: isWarn
                ? (pdfRows[0]?._extractionStatus === 'FAILED' ? 'PDF parse error' : 'Scanned PDF / incomplete text')
                : `${pdfRows.length} record(s) across ${pagesScanned}/${pagesTotal} page(s)`
            });
          } catch (pdfErr) {
            if (pdfErr?.name === 'AbortError') {
              fileSummary.push({ name: file.name, status: 'CANCELLED', count: 0, uncertainCount: 0, note: 'Cancelled during PDF/OCR scan' });
            } else {
              console.warn(`PDF parse error in ${file.name}:`, pdfErr);
              fileSummary.push({ name: file.name, status: 'FAILED', count: 0, uncertainCount: 0, note: pdfErr.message });
            }
          }
          continue;
        }

        // -------------------------------------------------------------
        // Ingest Images (Scanned deeds, photos, receipts)
        // -------------------------------------------------------------
        if (/\.(png|jpe?g|webp|bmp)$/i.test(lowerName)) {
          try {
            registerOriginalFile(file.name, { file, kind: 'image' });
            const imgRows = await parseImageFile(file, {
              signal: controller.signal,
              onProgress: (info) => {
                setProgress(prev => ({ ...prev, detail: info?.detail || '' }));
              }
            });
            const isWarn = imgRows.some(r => r._isWarning);
            const uncertainCount = imgRows.filter(
              r => r._extractionCertainty === 'UNCERTAIN' || r._isLowConfidenceOcr
            ).length;
            for (let r = 0; r < imgRows.length; r++) {
              combinedData.push(imgRows[r]);
            }
            if (!sheetNames.includes('Image_OCR')) sheetNames.push('Image_OCR');
            fileSummary.push({
              name: file.name,
              status: isWarn ? 'WARNING' : 'SUCCESS',
              count: imgRows.length,
              pagesTotal: 1,
              pagesScanned: 1,
              uncertainCount,
              note: isWarn ? 'OCR unavailable or empty text' : 'Image OCR processed'
            });
          } catch (imgErr) {
            if (imgErr?.name === 'AbortError') {
              fileSummary.push({ name: file.name, status: 'CANCELLED', count: 0, uncertainCount: 0, note: 'Cancelled during image OCR' });
            } else {
              console.warn(`Image OCR error in ${file.name}:`, imgErr);
              fileSummary.push({ name: file.name, status: 'FAILED', count: 0, uncertainCount: 0, note: imgErr.message });
            }
          }
          continue;
        }

        // -------------------------------------------------------------
        // Ingest Excel & Password-Protected Decryption Interceptor (Web Worker First)
        // -------------------------------------------------------------
        setProgress(prev => ({ ...prev, detail: `Parsing ${file.name} in background thread...` }));
        let workerRes = await parseSpreadsheetOffThread(buffer, file.name);
        if (!workerRes.ok && workerRes.isEncrypted) {
          workerRes = await new Promise((resolve) => {
            setEncryptedModalState({
              fileName: file.name,
              onDecrypt: async (password) => {
                const retry = await parseSpreadsheetOffThread(buffer, file.name, password);
                if (retry.ok) {
                  setEncryptedModalState(null);
                  resolve(retry);
                  return true;
                }
                if (retry.fallbackRequired) {
                  try {
                    const XLSX = await getXlsx();
                    parseBufferToWorkbook(XLSX, buffer, file.name, password);
                    setEncryptedModalState(null);
                    resolve({ fallbackRequired: true, password });
                    return true;
                  } catch {
                    return false;
                  }
                }
                return false;
              },
              onSkip: () => {
                setEncryptedModalState(null);
                resolve({ cancelled: true });
              }
            });
          });
        }

        if (workerRes.ok) {
          let addedCount = 0;
          for (let r = 0; r < workerRes.rows.length; r++) {
            const row = workerRes.rows[r];
            const dedupeKey = `${file.name}_${row.source_sheet || ''}_${canonicalRecordHash(row)}`;
            if (!seenRecords.has(dedupeKey)) {
              seenRecords.add(dedupeKey);
              combinedData.push(row);
              addedCount++;
            }
          }
          for (const sn of workerRes.sheetNames) {
            if (!sheetNames.includes(sn)) sheetNames.push(sn);
          }
          registerOriginalFile(file.name, { file, kind: 'spreadsheet', sheets: workerRes.originalSheetsData });
          fileSummary.push({
            name: file.name,
            status: addedCount > 0 ? 'SUCCESS' : 'WARNING',
            count: addedCount,
            sheets: workerRes.sheetCount,
            uncertainCount: 0,
            note: addedCount === 0
              ? 'Sheet contained 0 data rows'
              : `${workerRes.sheetCount} sheet(s)${workerRes.headerOffsetNotes?.length ? ` (${workerRes.headerOffsetNotes[0]})` : ''}`
          });
          continue;
        }

        if (workerRes.cancelled || (!workerRes.fallbackRequired && workerRes.error)) {
          fileSummary.push({ name: file.name, status: 'FAILED', count: 0, uncertainCount: 0, note: workerRes.error || 'Could not decrypt or read workbook' });
          continue;
        }

        // Main-thread fallback (when Web Workers are unavailable)
        const XLSX = await getXlsx();
        let workbook = null;
        try {
          workbook = parseBufferToWorkbook(XLSX, buffer, file.name, workerRes.password || null);
        } catch (readErr) {
          if (isEncryptedError(readErr)) {
            workbook = await new Promise((resolve) => {
              setEncryptedModalState({
                fileName: file.name,
                onDecrypt: async (password) => {
                  try {
                    const wb = parseBufferToWorkbook(XLSX, buffer, file.name, password);
                    setEncryptedModalState(null);
                    resolve(wb);
                    return true;
                  } catch {
                    return false;
                  }
                },
                onSkip: () => {
                  setEncryptedModalState(null);
                  resolve(null);
                }
              });
            });
          } else {
            console.warn(`Workbook parse error in ${file.name}:`, readErr);
          }
        }

        if (!workbook) {
          fileSummary.push({ name: file.name, status: 'FAILED', count: 0, uncertainCount: 0, note: 'Could not decrypt or read workbook' });
          continue;
        }

        const currentSheets = workbook?.SheetNames || [];
        if (currentSheets.length === 0) {
          fileSummary.push({ name: file.name, status: 'FAILED', count: 0, uncertainCount: 0, note: 'No sheets found' });
          continue;
        }

        let fileRowCount = 0;
        let headerOffsetNotes = [];
        const originalSheetsData = {};
        for (let s = 0; s < currentSheets.length; s++) {
          const sheetName = currentSheets[s];
          const ws = workbook.Sheets[sheetName];
          const { rows: sheetRows, headerRowOffset, originalSheet } = extractWorksheetRecords(XLSX, ws, workbook, file.name, sheetName);
          originalSheetsData[sheetName] = originalSheet;
          if (headerRowOffset > 0) {
            headerOffsetNotes.push(`${sheetName}: header row ${headerRowOffset + 1}`);
          }

          for (let r = 0; r < sheetRows.length; r++) {
            if (r > 0 && r % 2000 === 0) {
              if (controller.signal.aborted) break;
              setProgress(prev => ({
                ...prev,
                records: combinedData.length,
                detail: `Indexing ${file.name} (${r.toLocaleString()} / ${sheetRows.length.toLocaleString()} rows)...`
              }));
              await new Promise(resolve => setTimeout(resolve, 0));
            }
            const enriched = sheetRows[r];
            // Include full canonical row hash so distinct flats/units sharing a docno are never silently dropped
            const dedupeKey = `${file.name}_s${s}_${canonicalRecordHash(enriched)}`;
            if (!seenRecords.has(dedupeKey)) {
              seenRecords.add(dedupeKey);
              combinedData.push(enriched);
              fileRowCount++;
            }
          }

          if (!sheetNames.includes(sheetName)) {
            sheetNames.push(sheetName);
          }
        }
        registerOriginalFile(file.name, { file, kind: 'spreadsheet', sheets: originalSheetsData });

        fileSummary.push({
          name: file.name,
          status: fileRowCount > 0 ? 'SUCCESS' : 'WARNING',
          count: fileRowCount,
          sheets: currentSheets.length,
          uncertainCount: 0,
          note: fileRowCount === 0
            ? 'Sheet contained 0 data rows'
            : `${currentSheets.length} sheet(s)${headerOffsetNotes.length ? ` (${headerOffsetNotes[0]})` : ''}`
        });
      }

      if (combinedData.length === 0) {
        const wasCancelled = fileSummary.some(f => f.status === 'CANCELLED');
        setError(wasCancelled ? 'Scan cancelled before extracting records.' : 'No readable records found in the uploaded file(s). Please verify file contents.');
        setIsLoading(false);
        return;
      }

      setIsLoading(false);

      onDataParsed({
        data: combinedData,
        workbook: null,
        sheetNames: sheetNames.length > 0 ? sheetNames : ['Consolidated_Records'],
        activeSheet: sheetNames[0] || 'Consolidated_Records',
        uploadedFileNames: files.map(f => f.name),
        fileName: files.length === 1 ? files[0].name : `${files.length} Merged Spreadsheets (${combinedData.length.toLocaleString()} rows)`,
        importSummary: {
          total: files.length,
          success: fileSummary.filter(f => f.status === 'SUCCESS').length,
          warning: fileSummary.filter(f => f.status === 'WARNING').length,
          failed: fileSummary.filter(f => f.status === 'FAILED').length,
          cancelled: fileSummary.filter(f => f.status === 'CANCELLED').length,
          uncertainRows: fileSummary.reduce((sum, f) => sum + (f.uncertainCount || 0), 0),
          files: fileSummary
        }
      });

    } catch (err) {
      console.error('File parsing error:', err);
      setIsLoading(false);
      setError(`Failed to read the file(s): ${err.message || 'Check if file format is supported.'}`);
    } finally {
      abortControllerRef.current = null;
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      processFiles(files);
    }
  };

  const handleFileInput = (e) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      processFiles(files);
    }
  };

  return (
    <div style={{ textAlign: 'center', padding: '1rem' }}>
      <h2 className="card-title" style={{ textAlign: 'left', borderBottom: 'none', marginBottom: '0.35rem' }}>
        {isAppendMode ? '➕ Add More Files to Current Workspace' : '📂 Upload Any Spreadsheet & Data Files (50+ Files Supported)'}
      </h2>
      <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginBottom: '1.5rem', textAlign: 'left' }}>
        {isAppendMode
          ? 'Select additional Excel, CSV, PDF, or scanned files. New records will be merged into your existing searchable workspace.'
          : 'Drag & drop single or bulk spreadsheets (1 to 50+ files supported). Works with any data format (Excel, CSV, TSV, Text). Fast, non-blocking browser engine.'}
      </p>

      <div 
        className={`dropzone ${isDragging ? 'active' : ''}`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => !isLoading && document.getElementById('file-upload-input').click()}
        style={{
          border: isDragging ? '2px dashed #3b82f6' : '2px dashed var(--border-color)',
          borderRadius: '12px',
          padding: '2.5rem 1.5rem',
          cursor: isLoading ? 'wait' : 'pointer',
          background: isDragging ? 'rgba(59, 130, 246, 0.05)' : 'var(--bg-main)',
          transition: 'all 0.2s ease'
        }}
      >
        <div style={{ fontSize: '3.2rem', marginBottom: '0.85rem' }}>
          {isLoading ? '⏳' : '📥'}
        </div>
        
        {isLoading ? (
          <div>
            <h3 style={{ color: 'var(--text-main)', fontSize: '1.15rem', marginBottom: '0.5rem' }}>
              Merging & Processing {progress.total} Files Without Freezing...
            </h3>
            
            <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', marginBottom: '0.75rem', fontFamily: 'monospace' }}>
              {progress.currentFileName}
            </p>

            {/* Interactive Animated Progress Bar */}
            <div style={{ width: '100%', maxWidth: '420px', margin: '0.5rem auto' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.35rem' }}>
                <span>File {progress.current} of {progress.total}</span>
                <span style={{ fontWeight: 700, color: '#3b82f6' }}>{progress.percent}%</span>
              </div>
              <div style={{ height: '8px', background: 'var(--border-color)', borderRadius: '4px', overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${progress.percent}%`, background: '#3b82f6', transition: 'width 0.15s ease' }} />
              </div>
              <div style={{ fontSize: '0.8rem', color: '#10b981', fontWeight: 600, marginTop: '0.5rem' }}>
                ⚡ {progress.records.toLocaleString()} unique records compiled systematically
              </div>
              {progress.detail && (
                <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '0.3rem' }}>
                  {progress.detail}
                </div>
              )}
              <div style={{ marginTop: '0.85rem' }}>
                <button
                  type="button"
                  onClick={handleCancelProcessing}
                  style={{
                    padding: '0.35rem 0.9rem',
                    borderRadius: '6px',
                    border: '1px solid #ef4444',
                    background: 'rgba(239, 68, 68, 0.1)',
                    color: '#dc2626',
                    fontWeight: 700,
                    fontSize: '0.8rem',
                    cursor: 'pointer'
                  }}
                >
                  🛑 Cancel Scan
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            <h3 style={{ color: 'var(--text-main)', fontSize: '1.15rem', marginBottom: '0.4rem', fontWeight: 700 }}>
              Drag & Drop your spreadsheets, PDFs, or Scans here
            </h3>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginBottom: '1.25rem' }}>
              Supports Excel, CSV, Government Index-II PDFs, Scanned Photos & Password-Protected Files (1 to 50+ files)
            </p>
            <input 
              id="file-upload-input"
              type="file" 
              multiple
              accept=".xlsx, .xls, .csv, .tsv, .txt, .xlsm, .xlsb, .ods, .pdf, .png, .jpg, .jpeg, .webp, *" 
              style={{ display: 'none' }} 
              onChange={handleFileInput}
            />
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.75rem', padding: '4px 10px', background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '4px', color: 'var(--text-muted)', fontWeight: '600' }}>.XLSX / .XLS</span>
              <span style={{ fontSize: '0.75rem', padding: '4px 10px', background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '4px', color: 'var(--text-muted)', fontWeight: '600' }}>.CSV / .TSV / .TXT</span>
              <span style={{ fontSize: '0.75rem', padding: '4px 10px', background: 'rgba(239, 68, 68, 0.1)', border: '1px solid #ef4444', borderRadius: '4px', color: '#ef4444', fontWeight: '700' }}>📄 .PDF (Index-II Deeds)</span>
              <span style={{ fontSize: '0.75rem', padding: '4px 10px', background: 'rgba(16, 185, 129, 0.1)', border: '1px solid #10b981', borderRadius: '4px', color: '#10b981', fontWeight: '700' }}>🖼️ .PNG / .JPG (Scanned OCR)</span>
              <span style={{ fontSize: '0.75rem', padding: '4px 10px', background: 'rgba(245, 158, 11, 0.1)', border: '1px solid #f59e0b', borderRadius: '4px', color: '#f59e0b', fontWeight: '700' }}>🔒 Password Unlocker</span>
              <span style={{ fontSize: '0.75rem', padding: '4px 10px', background: '#3b82f6', color: '#fff', borderRadius: '4px', fontWeight: '700' }}>🚀 50+ BULK FILES</span>
            </div>
          </>
        )}
      </div>

      {/* Password Prompt Modal for Encrypted Files */}
      {encryptedModalState && (
        <PasswordPromptModal
          fileName={encryptedModalState.fileName}
          onDecrypt={encryptedModalState.onDecrypt}
          onSkip={encryptedModalState.onSkip}
        />
      )}

      {error && (
        <div style={{
          marginTop: '1.5rem',
          padding: '1rem',
          backgroundColor: 'rgba(239, 68, 68, 0.1)',
          border: '1px solid #ef4444',
          borderRadius: '8px',
          color: '#ef4444',
          textAlign: 'left',
          fontSize: '0.9rem'
        }}>
          <strong>⚠️ {error}</strong>
        </div>
      )}
    </div>
  );
};

export default FileUpload;
