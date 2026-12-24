import { enrichRow, normalizeDevanagariDigits } from './propertyParser.js';

// Extract Maharashtra IGR Index-II deed fields from raw text
export function parseIgrIndex2Text(fullText, fileName, pageTexts = null) {
  const records = [];

  // Split by deed header markers if multiple deeds exist in the text (supports "दस्तऐवज क्र.", "द. क्र.", "दस्तऐवज क्रमांक", "Doc No.")
  const rawBlocks = fullText.split(/(?=(?:[०-९\d]+\.\s*)?(?:दस्तऐवज\s*(?:क्र\.|क्रमांक|नं\.?)|द\.\s*क्र\.|Doc(?:ument)?\s*No\.?)\s*[:\-])/i).filter(b => b.trim().length > 30);
  // Filter out any preamble block before the first deed that does not contain a deed identifier
  const deedBlocks = rawBlocks.filter(b => /(?:दस्तऐवज|द\.\s*क्र|Doc(?:ument)?\s*No)/i.test(b));
  const blocksToProcess = deedBlocks.length > 0 ? deedBlocks : [fullText];

  for (let bIdx = 0; bIdx < blocksToProcess.length; bIdx++) {
    const block = blocksToProcess[bIdx];

    // Identify exact originating page when pageTexts are supplied
    let sourcePage = 1;
    if (Array.isArray(pageTexts) && pageTexts.length > 0) {
      const probe = block.trim().slice(0, 60).replace(/\s+/g, ' ');
      const foundIdx = pageTexts.findIndex(pt => pt.replace(/\s+/g, ' ').includes(probe));
      if (foundIdx >= 0) sourcePage = foundIdx + 1;
    }

    // Match document number: e.g. "दस्तऐवज क्र. : 16060 / 2024", Devanagari "१६०६० / २०२४", or "Doc No: 16060"
    const docNoMatch = block.match(/(?:[०-९\d]+\.\s*)?(?:दस्तऐवज\s*(?:क्र\.|क्रमांक|नं\.?)|द\.\s*क्र\.|Doc(?:ument)?\s*No\.?)\s*[:\-]?\s*([०-९\d]+)/i);
    const docNo = docNoMatch ? normalizeDevanagariDigits(docNoMatch[1]).replace(/\s+/g, '') : '';

    // Match registration date: e.g. "नोंदणी दिनांक : 15/04/2024" or Devanagari "१५/०४/२०२४"
    const dateMatch = block.match(/(?:[०-९\d]+\.\s*)?(?:नोंदणी\s*दिनांक|Reg(?:istration)?\s*Date)\s*[:\-]?\s*([०-९\d]{1,2}[\/\-][०-९\d]{1,2}[\/\-][०-९\d]{4})/i) ||
                      block.match(/([०-९\d]{1,2}[\/\-][०-९\d]{1,2}[\/\-][०-९\d]{4})/);
    const regDate = dateMatch ? normalizeDevanagariDigits(dateMatch[1]) : '';

    // Match document name: e.g. "खरेदीखत" or "Agreement to Sale"
    const docNameMatch = block.match(/(?:[०-९\d]+\.\s*)?(?:दस्तऐवजाचा\s*प्रकार|Deed\s*Type|Document\s*Type)\s*[:\-]?\s*([^\n\r]+)/i);
    const docName = docNameMatch ? docNameMatch[1].trim() : (block.includes('खरेदीखत') ? 'खरेदीखत (Sale Deed)' : (block.includes('गहाणखत') ? 'गहाणखत (Mortgage)' : 'Unidentified Deed Type'));

    // Match SRO office: e.g. "हवेली क्र. ३" or "Haveli No. 3"
    const sroMatch = block.match(/(?:[०-९\d]+\.\s*)?(?:दुय्यम\s*निबंधक|Sub-Registrar|SRO)\s*[:\-]?\s*([^\n\r]+)/i);
    const sroName = sroMatch ? sroMatch[1].trim() : '';

    // Financial amounts: Consideration & Market Value (supporting both English and Devanagari numerals)
    const consMatch = block.match(/(?:[०-९\d]+\.\s*)?(?:मोबदला|Consideration(?:\s*Amount)?)\s*[:\-]?\s*(?:₹|Rs\.?)?\s*([०-९\d,]+)/i);
    const consAmt = consMatch ? parseFloat(normalizeDevanagariDigits(consMatch[1]).replace(/,/g, '')) : 0;

    const mktMatch = block.match(/(?:[०-९\d]+\.\s*)?(?:बाजारभाव|Market\s*Value)\s*[:\-]?\s*(?:₹|Rs\.?)?\s*([०-९\d,]+)/i);
    const mktVal = mktMatch ? parseFloat(normalizeDevanagariDigits(mktMatch[1]).replace(/,/g, '')) : 0;

    const stampMatch = block.match(/(?:[०-९\d]+\.\s*)?(?:मुद्रांक\s*शुल्क|Stamp\s*Duty)\s*[:\-]?\s*(?:₹|Rs\.?)?\s*([०-९\d,]+)/i);
    const stampDuty = stampMatch ? parseFloat(normalizeDevanagariDigits(stampMatch[1]).replace(/,/g, '')) : 0;

    const regFeeMatch = block.match(/(?:[०-९\d]+\.\s*)?(?:नोंदणी\s*फी|Registration\s*Fee)\s*[:\-]?\s*(?:₹|Rs\.?)?\s*([०-९\d,]+)/i);
    const regFee = regFeeMatch ? parseFloat(normalizeDevanagariDigits(regFeeMatch[1]).replace(/,/g, '')) : 0;

    // Parties: Multi-line capture supporting multiple co-sellers / co-buyers until next Index-II field label
    const nextFieldLookahead = '(?=\\n\\s*(?:[०-९\\d]+\\.\\s*)?(?:दस्तऐवज|नोंदणी|दुय्यम|बाजारभाव|मुद्रांक|मोबदला|मिळकतीचे|इतर|Seller|Purchaser|Buyer|Property|Consideration|Market|Stamp|Registration|Deed|SRO)|$)';
    const sellerMatch = block.match(new RegExp(`(?:[०-९\\d]+\\.\\s*)?(?:दस्तऐवज\\s*करून\\s*देणारा|Seller|Licensor|देणारा)\\s*[:\\-]?\\s*([\\s\\S]+?)${nextFieldLookahead}`, 'i'));
    const sellerParty = sellerMatch ? sellerMatch[1].split(/\r?\n/).map(s => s.trim()).filter(Boolean).join('; ') : '';

    const buyerMatch = block.match(new RegExp(`(?:[०-९\\d]+\\.\\s*)?(?:दस्तऐवज\\s*करून\\s*घेणारा|Purchaser|Buyer|Licensee|घेणारा)\\s*[:\\-]?\\s*([\\s\\S]+?)${nextFieldLookahead}`, 'i'));
    const buyerParty = buyerMatch ? buyerMatch[1].split(/\r?\n/).map(s => s.trim()).filter(Boolean).join('; ') : '';

    // Property Description: Flat no, Survey No, Society
    const descMatch = block.match(/(?:[०-९\d]+\.\s*)?(?:मिळकतीचे\s*वर्णन|Property\s*Description|वर्णन)\s*[:\-]?\s*([\s\S]+?)(?=(?:इतर\s*माहिती|नोंदणी\s*दिनांक|$))/i);
    const propDesc = descMatch ? descMatch[1].trim().replace(/\s+/g, ' ') : block.slice(0, 300);

    // Extraction Certainty Scoring & Semantic Calibration:
    // Distinguish genuine extractions from inferred defaults, missing critical fields,
    // and misleading field associations.
    const isDocNoExtracted = Boolean(docNo);
    const isRegDateExtracted = Boolean(regDate);
    const isConsiderationExtracted = consAmt > 0;
    const areBothPartiesExtracted = Boolean(sellerParty && buyerParty);
    const isPartialPartiesExtracted = Boolean(sellerParty || buyerParty) && !areBothPartiesExtracted;
    const isDuplicateParties = Boolean(sellerParty && buyerParty && sellerParty.toLowerCase() === buyerParty.toLowerCase());
    const isPropertyExtracted = propDesc.length >= 25;

    const fieldConfidence = {
      docno: isDocNoExtracted ? 'EXTRACTED' : 'MISSING',
      registrationdate: isRegDateExtracted ? 'EXTRACTED' : 'UNSTATED',
      consideration: isConsiderationExtracted ? 'EXTRACTED' : 'UNSTATED',
      parties: isDuplicateParties ? 'SUSPICIOUS_DUPLICATE' : areBothPartiesExtracted ? 'EXTRACTED' : isPartialPartiesExtracted ? 'PARTIAL' : 'MISSING',
      property: isPropertyExtracted ? 'EXTRACTED' : 'BRIEF'
    };

    let confidenceScore = 100;
    // Missing document identifier is a primary defect: deduct 35 points
    if (!isDocNoExtracted) confidenceScore -= 35;
    // Missing registration date: deduct 15 points
    if (!isRegDateExtracted) confidenceScore -= 15;
    // Unstated consideration: deduct 15 points
    if (!isConsiderationExtracted) confidenceScore -= 15;
    // Parties evaluation
    if (isDuplicateParties) {
      confidenceScore -= 25; // Misleading association / duplicate extraction
    } else if (!sellerParty && !buyerParty) {
      confidenceScore -= 35; // Both parties missing
    } else if (isPartialPartiesExtracted) {
      confidenceScore -= 15; // Only one party extracted
    }
    // Brief or unextracted property description
    if (!isPropertyExtracted) confidenceScore -= 15;

    // Hard safeguard: A deed can NEVER be HIGH certainty if docno is missing, both parties missing, or duplicate parties
    const extractionCertainty = (confidenceScore >= 80 && isDocNoExtracted && (sellerParty || buyerParty) && !isDuplicateParties)
      ? 'HIGH'
      : (confidenceScore >= 50 && (isDocNoExtracted || (sellerParty && buyerParty)))
        ? 'MEDIUM'
        : 'UNCERTAIN';

    const parsedRow = {
      docno: docNo || '',
      registrationdate: regDate || '',
      docname: docName,
      sroname: sroName,
      consideration_amt: consAmt,
      marketvalue: mktVal,
      stampdutypaid: stampDuty,
      registrationfees: regFee,
      sellerparty: sellerParty || '',
      purchaserparty: buyerParty || '',
      propertydescription: propDesc,
      source_file: fileName,
      source_sheet: 'PDF_Extract',
      _extractionStatus: 'SUCCESS',
      _extractionSource: 'DIGITAL_PDF_TEXT',
      _extractionCertainty: extractionCertainty,
      _fieldConfidence: fieldConfidence,
      _confidenceScore: confidenceScore,
      _rawText: block.trim(),
      _deedIndex: bIdx + 1,
      _sourcePage: sourcePage
    };

    records.push(enrichRow(parsedRow));
  }
  return records;
}

/**
 * Reconstructs natural reading-order lines and horizontal column spans from PDF.js text items.
 * Handles multi-column tables and baseline jitter cleanly without flattening rows together.
 */
export function reconstructPdfPageLayout(items = []) {
  if (!Array.isArray(items) || items.length === 0) {
    return { lines: [], text: '' };
  }

  const normalized = [];
  for (const item of items) {
    const str = typeof item?.str === 'string' ? item.str : '';
    if (!str && !item?.hasEOL) continue;
    const t = Array.isArray(item?.transform) ? item.transform : null;
    // Handle both portrait and 90°/270° rotated PDF coordinate matrices
    const isRotated90 = t && Math.abs(t[1]) > Math.abs(t[0]) * 1.5;
    const rawX = t && Number.isFinite(t[4]) ? (isRotated90 ? -t[5] : t[4]) : 0;
    const rawY = t && Number.isFinite(t[5]) ? (isRotated90 ? t[4] : t[5]) : 0;
    const width = Number.isFinite(item?.width) && item.width > 0 ? item.width : (str.length * 4.5);
    normalized.push({ str, x: rawX, y: rawY, width, hasTransform: Boolean(t) });
  }

  if (normalized.length === 0) return { lines: [], text: '' };

  // Group into Y-bands (tolerance 3.5pt handles slight baseline wobble)
  const rowClusters = [];
  for (const it of normalized) {
    if (!it.str.trim()) continue;
    let targetCluster = null;
    for (let i = rowClusters.length - 1; i >= Math.max(0, rowClusters.length - 12); i--) {
      if (Math.abs(rowClusters[i].y - it.y) <= 3.5) {
        targetCluster = rowClusters[i];
        break;
      }
    }
    if (!targetCluster) {
      targetCluster = { y: it.y, items: [] };
      rowClusters.push(targetCluster);
    }
    targetCluster.items.push(it);
  }

  // Sort top-to-bottom (higher PDF Y = higher on page)
  rowClusters.sort((a, b) => b.y - a.y);

  const lines = rowClusters.map(cluster => {
    cluster.items.sort((a, b) => a.x - b.x);
    const charWidths = cluster.items
      .filter(it => it.str.trim().length > 0 && it.width > 0)
      .map(it => it.width / it.str.length)
      .sort((a, b) => a - b);
    const medianCharW = charWidths.length > 0 ? charWidths[Math.floor(charWidths.length / 2)] : 4.5;
    const colGapThreshold = Math.max(9, Math.min(18, medianCharW * 2.1));

    const spans = [];
    let currentSpan = null;

    for (const it of cluster.items) {
      const piece = it.str;
      if (!currentSpan) {
        currentSpan = { x: it.x, endX: it.x + it.width, text: piece };
        continue;
      }
      const gap = it.x - currentSpan.endX;
      if (gap > colGapThreshold) {
        if (currentSpan.text.trim()) {
          spans.push({ x: currentSpan.x, endX: currentSpan.endX, text: currentSpan.text.trim() });
        }
        currentSpan = { x: it.x, endX: it.x + it.width, text: piece };
      } else {
        const needsSpace = gap > 1.5 && !currentSpan.text.endsWith(' ') && !piece.startsWith(' ');
        currentSpan.text += (needsSpace ? ' ' : '') + piece;
        currentSpan.endX = Math.max(currentSpan.endX, it.x + it.width);
      }
    }
    if (currentSpan && currentSpan.text.trim()) {
      spans.push({ x: currentSpan.x, endX: currentSpan.endX, text: currentSpan.text.trim() });
    }

    const lineText = spans.map(s => s.text).join('  ');
    return { y: cluster.y, text: lineText, spans };
  }).filter(l => l.text.trim().length > 0);

  return {
    lines,
    text: lines.map(l => l.text).join('\n')
  };
}

/**
 * Extracts structured tabular rows when a generic digital PDF uses multi-column aligned layout.
 * Falls back cleanly if the PDF is prose rather than a table.
 */
export function parseTabularPdfPages(pageLayouts, fileName, numPages) {
  const MAX_GENERIC_PDF_ROWS = 25000;
  let candidateHeader = null;
  let candidateHeaderPage = 0;
  let candidateHeaderIdx = -1;

  for (let p = 0; p < pageLayouts.length; p++) {
    const lines = pageLayouts[p].lines || [];
    for (let i = 0; i < lines.length; i++) {
      const spans = lines[i].spans || [];
      const multiFollowing = lines.slice(i + 1, i + 6).filter(l => (l.spans || []).length >= 2).length;
      // eslint-disable-next-line no-misleading-character-class
      const alphaSpans = spans.filter(s => /[A-Za-z\u0900-\u097F]/.test(s.text) && s.text.length <= 48).length;
      if (spans.length >= 3 && alphaSpans >= 2 && multiFollowing >= 2) {
        candidateHeader = spans;
        candidateHeaderPage = p;
        candidateHeaderIdx = i;
        break;
      }
    }
    if (candidateHeader) break;
  }

  if (candidateHeader) {
    const usedHeaders = new Set();
    const colAnchors = candidateHeader.map((sp, idx) => {
      let base = sp.text.replace(/\s+/g, ' ').trim() || `Column_${idx + 1}`;
      if (usedHeaders.has(base)) base = `${base}_${idx + 1}`;
      usedHeaders.add(base);
      return {
        name: base,
        midX: (sp.x + sp.endX) / 2,
        x: sp.x
      };
    });
    const headerSignature = colAnchors.map(c => c.name.toLowerCase()).join('|');
    const structuredRows = [];

    for (let p = candidateHeaderPage; p < pageLayouts.length && structuredRows.length < MAX_GENERIC_PDF_ROWS; p++) {
      const lines = pageLayouts[p].lines || [];
      const startLine = p === candidateHeaderPage ? candidateHeaderIdx + 1 : 0;
      for (let lIdx = startLine; lIdx < lines.length && structuredRows.length < MAX_GENERIC_PDF_ROWS; lIdx++) {
        const line = lines[lIdx];
        const spans = line.spans || [];
        if (spans.length === 0) continue;

        // Append single-span wrapped continuation line to the matching column of the previous row
        if (spans.length === 1 && structuredRows.length > 0 && p === candidateHeaderPage) {
          const sp = spans[0];
          const spMid = (sp.x + sp.endX) / 2;
          let bestCol = colAnchors[0];
          let bestDist = Infinity;
          for (const col of colAnchors) {
            const dist = Math.min(Math.abs(spMid - col.midX), Math.abs(sp.x - col.x));
            if (dist < bestDist) {
              bestDist = dist;
              bestCol = col;
            }
          }
          if (bestDist < 90) {
            const prevRow = structuredRows[structuredRows.length - 1];
            prevRow[bestCol.name] = prevRow[bestCol.name] ? `${prevRow[bestCol.name]} ${sp.text}` : sp.text;
            continue;
          }
        }
        if (spans.length < 2) continue;

        const rowSig = spans.map(s => s.text.toLowerCase()).join('|');
        if (rowSig === headerSignature) continue; // Skip repeated page headers

        const rowObj = {
          row_id: structuredRows.length + 1,
          source_file: fileName,
          source_sheet: `Page_${p + 1}`,
          _extractionStatus: 'SUCCESS',
          _extractionSource: 'DIGITAL_PDF_TABLE',
          _pageCount: numPages,
          _sourcePage: p + 1,
          _sourceLine: lIdx + 1
        };
        for (const col of colAnchors) rowObj[col.name] = '';

        for (const sp of spans) {
          const spMid = (sp.x + sp.endX) / 2;
          let bestCol = colAnchors[0];
          let bestDist = Infinity;
          for (const col of colAnchors) {
            const dist = Math.min(Math.abs(spMid - col.midX), Math.abs(sp.x - col.x));
            if (dist < bestDist) {
              bestDist = dist;
              bestCol = col;
            }
          }
          rowObj[bestCol.name] = rowObj[bestCol.name]
            ? `${rowObj[bestCol.name]} ${sp.text}`
            : sp.text;
        }
        structuredRows.push(enrichRow(rowObj));
      }
    }

    if (structuredRows.length >= 2) {
      return structuredRows;
    }
  }

  return null;
}

// In-Browser PDF Text Extractor (100% Client-Side & Zero-CDN Offline Privacy)
export async function parsePdfBuffer(arrayBuffer, fileName, options = {}) {
  const { onProgress = null, signal = null } = options;
  try {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const pdfModule = await import('pdfjs-dist/build/pdf.js');
    const pdfjsLib = pdfModule.default || pdfModule;
    if (pdfjsLib.GlobalWorkerOptions && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
      // Local self-hosted worker: prevents CDN leakage and enables true offline capability
      const base = typeof window !== 'undefined' && window.location 
        ? (window.location.origin + window.location.pathname.replace(/[^/]*$/, ''))
        : '';
      pdfjsLib.GlobalWorkerOptions.workerSrc = base ? `${base}pdf.worker.min.js` : './pdf.worker.min.js';
    }

    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
    const pdf = await loadingTask.promise;
    const numPages = pdf.numPages;
    const pageLayouts = [];
    const pageTexts = [];

    for (let i = 1; i <= numPages; i++) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (onProgress) {
        onProgress({
          status: 'reading_pdf',
          progress: Math.round(((i - 1) / numPages) * 100),
          detail: `Reading PDF page ${i} of ${numPages}...`
        });
      }
      const page = await pdf.getPage(i);
      const textContent = await page.getTextContent();
      const layout = reconstructPdfPageLayout(textContent.items);
      pageLayouts.push(layout);
      pageTexts.push(layout.text);
    }

    const fullPdfText = pageTexts.join('\n');
    const hasSufficientText = pageTexts.some(pt => pt.trim().length > 20);

    // Scanned PDF detection: if embedded text layer is empty or unusable, invoke offline WASM OCR across all pages
    if (!hasSufficientText) {
      if (typeof window !== 'undefined' && typeof document !== 'undefined') {
        try {
          const { ocrScannedPdf } = await import('./ocrEngine.js');
          return await ocrScannedPdf(pdf, fileName, { onProgress, signal });
        } catch (ocrErr) {
          if (ocrErr?.name === 'AbortError') throw ocrErr;
          console.warn('Scanned PDF OCR attempt failed, using fallback advisory:', ocrErr);
        }
      }
      return [{
        docno: '',
        registrationdate: '',
        docname: 'Scanned Document (No Embedded Text)',
        sroname: '',
        consideration_amt: 0,
        marketvalue: 0,
        stampdutypaid: 0,
        registrationfees: 0,
        sellerparty: '',
        purchaserparty: '',
        propertydescription: `This PDF (${fileName}, ${numPages} page${numPages > 1 ? 's' : ''}) appears to be a scanned image with no embedded digital text layer. Real-time OCR or searchable PDF conversion is recommended.`,
        source_file: fileName,
        source_sheet: 'Scanned_PDF',
        _extractionStatus: 'SCANNED_NEEDS_OCR',
        _extractionCertainty: 'UNCERTAIN',
        _isWarning: true,
        _pageCount: numPages
      }];
    }

    // Strategy 1: Check if this is an IGR Index-II or Government Deed PDF
    if (fullPdfText.includes('दस्त') || fullPdfText.includes('नोंदणी') || fullPdfText.includes('Index') || fullPdfText.includes('मोबदला')) {
      return parseIgrIndex2Text(fullPdfText, fileName, pageTexts);
    }

    // Strategy 2A: Coordinate-aware Tabular PDF table extraction
    const tabularRows = parseTabularPdfPages(pageLayouts, fileName, numPages);
    if (tabularRows && tabularRows.length > 0) {
      return tabularRows;
    }

    // Strategy 2B: Generic line-by-line PDF parsing (up to 25,000 lines with exact page & line provenance)
    const genericRows = [];
    for (let p = 0; p < pageTexts.length; p++) {
      const pLines = pageTexts[p].split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 5);
      for (let lIdx = 0; lIdx < pLines.length && genericRows.length < 25000; lIdx++) {
        genericRows.push({
          row_id: genericRows.length + 1,
          pdf_text: pLines[lIdx],
          source_file: fileName,
          source_sheet: `Page_${p + 1}`,
          _extractionStatus: 'SUCCESS',
          _extractionSource: 'DIGITAL_PDF_TEXT',
          _pageCount: numPages,
          _sourcePage: p + 1,
          _sourceLine: lIdx + 1
        });
      }
    }

    if (genericRows.length === 0) {
      genericRows.push({
        row_id: 1,
        content: fullPdfText.slice(0, 500),
        source_file: fileName,
        source_sheet: 'Page_1',
        _extractionStatus: 'PARTIAL',
        _extractionCertainty: 'UNCERTAIN',
        _pageCount: numPages,
        _sourcePage: 1,
        _sourceLine: 1
      });
    }

    return genericRows;
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    console.warn('PDF parsing error, falling back to text stream:', err);
    try {
      const decoder = new TextDecoder('utf-8');
      const text = decoder.decode(new Uint8Array(arrayBuffer));
      if (text.includes('दस्त') || text.includes('नोंदणी')) {
        return parseIgrIndex2Text(text, fileName);
      }
    } catch {
      // Fall through to error response
    }

    return [{
      docno: 'PARSE_ERROR',
      registrationdate: '',
      docname: 'PDF Parse Error',
      sroname: '',
      consideration_amt: 0,
      marketvalue: 0,
      stampdutypaid: 0,
      registrationfees: 0,
      sellerparty: '',
      purchaserparty: '',
      propertydescription: `Failed to parse PDF document: ${err.message}`,
      source_file: fileName,
      source_sheet: 'Error_Log',
      _extractionStatus: 'FAILED',
      _extractionCertainty: 'UNCERTAIN',
      _isWarning: true
    }];
  }
}
