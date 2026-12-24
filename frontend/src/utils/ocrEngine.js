// 100% Client-Side Local Marathi & English OCR Engine (Zero External Telemetry / Offline WASM)
import { createWorker } from 'tesseract.js';
import { parseIgrIndex2Text } from './pdfParser.js';

let activeWorker = null;

// Determine local asset paths dynamically for browser origin & deployment path
function getLocalAssetPaths() {
  let base = '';
  if (typeof window !== 'undefined' && window.location) {
    base = window.location.origin + window.location.pathname.replace(/[^/]*$/, '');
  }
  return {
    workerPath: base ? `${base}tesseract/worker.min.js` : './tesseract/worker.min.js',
    corePath: base ? `${base}tesseract/tesseract-core-simd-lstm.wasm.js` : './tesseract/tesseract-core-simd-lstm.wasm.js',
    langPath: base ? `${base}tesseract/lang-data` : './tesseract/lang-data'
  };
}

// Initialize Tesseract worker with Marathi + English local traineddata
export async function getOrCreateOcrWorker(languages = 'mar+eng', onProgress = null) {
  try {
    const paths = getLocalAssetPaths();
    const worker = await createWorker(languages, 1, {
      workerPath: paths.workerPath,
      corePath: paths.corePath,
      langPath: paths.langPath,
      cacheMethod: 'write',
      logger: (m) => {
        if (onProgress && typeof onProgress === 'function') {
          if (m.status === 'recognizing text') {
            onProgress({
              status: 'recognizing',
              progress: Math.round((m.progress || 0) * 100),
              detail: `Recognizing text (${Math.round((m.progress || 0) * 100)}%)`
            });
          } else {
            onProgress({
              status: m.status,
              progress: Math.round((m.progress || 0) * 100),
              detail: m.status
            });
          }
        }
      }
    });
    activeWorker = worker;
    return worker;
  } catch (err) {
    console.warn('Failed to initialize local Tesseract OCR worker:', err);
    throw err;
  }
}

// Terminate OCR worker to free browser memory
export async function terminateOcrWorker() {
  if (activeWorker) {
    try {
      await activeWorker.terminate();
    } catch {
      // Ignore termination cleanup errors
    } finally {
      activeWorker = null;
    }
  }
}

// Contrast-stretch & grayscale preprocessing for cleaner Devanagari/English OCR on noisy or faded scans
export function preprocessCanvasForOcr(canvas) {
  if (!canvas || typeof canvas.getContext !== 'function') return canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) || canvas.getContext('2d');
  if (!ctx || !canvas.width || !canvas.height) return canvas;

  try {
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imgData.data;
    const pixelCount = canvas.width * canvas.height;
    const hist = new Uint32Array(256);
    const gray = new Uint8Array(pixelCount);

    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const luma = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      gray[p] = luma;
      hist[luma]++;
    }

    // 2nd to 98th percentile linear contrast stretch
    const lowTarget = Math.floor(pixelCount * 0.02);
    const highTarget = Math.floor(pixelCount * 0.98);
    let cum = 0;
    let minVal = 0;
    let maxVal = 255;
    for (let v = 0; v < 256; v++) {
      cum += hist[v];
      if (cum >= lowTarget) {
        minVal = v;
        break;
      }
    }
    cum = 0;
    for (let v = 255; v >= 0; v--) {
      cum += hist[v];
      if (cum >= pixelCount - highTarget) {
        maxVal = v;
        break;
      }
    }

    const range = Math.max(16, maxVal - minVal);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const stretched = Math.max(0, Math.min(255, Math.round(((gray[p] - minVal) * 255) / range)));
      data[i] = stretched;
      data[i + 1] = stretched;
      data[i + 2] = stretched;
    }
    ctx.putImageData(imgData, 0, 0);
  } catch (err) {
    console.warn('Canvas OCR preprocessing skipped:', err);
  }
  return canvas;
}

// Render a single PDF.js page onto an HTML canvas at high resolution for OCR
export async function renderPdfPageToCanvas(pdfPage, scale = 2.0) {
  if (typeof document === 'undefined') return null;
  const viewport = pdfPage.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const canvasContext = canvas.getContext('2d');
  await pdfPage.render({ canvasContext, viewport }).promise;
  return canvas;
}

// Perform client-side OCR on an image (File, Blob, or HTMLCanvasElement)
export async function recognizeImage(imageSource, options = {}) {
  const { onProgress, languages = 'mar+eng', signal = null } = options;
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  try {
    const worker = await getOrCreateOcrWorker(languages, onProgress);
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const result = await worker.recognize(imageSource);
    return {
      success: true,
      text: result.data.text || '',
      confidence: result.data.confidence || 0,
      words: result.data.words || []
    };
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    console.warn('Image OCR failed:', err);
    return {
      success: false,
      text: '',
      confidence: 0,
      error: err.message || 'Unknown OCR error'
    };
  }
}

// Perform client-side multi-page scanned PDF OCR across ALL pages (zero hidden page truncation)
export async function ocrScannedPdf(pdfDoc, fileName, onProgressOrOptions) {
  const isFn = typeof onProgressOrOptions === 'function';
  const onProgress = isFn ? onProgressOrOptions : onProgressOrOptions?.onProgress || null;
  const signal = isFn ? null : onProgressOrOptions?.signal || null;

  const numPages = pdfDoc.numPages;
  const pageOcrResults = [];
  let combinedOcrText = '';
  let totalConfidence = 0;

  try {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const worker = await getOrCreateOcrWorker('mar+eng', onProgress);

    for (let pageNum = 1; pageNum <= numPages; pageNum++) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (onProgress) {
        onProgress({
          status: 'rendering_page',
          progress: Math.round(((pageNum - 1) / numPages) * 100),
          detail: `OCR Scanning Page ${pageNum} of ${numPages}...`
        });
      }

      const page = await pdfDoc.getPage(pageNum);
      const canvas = await renderPdfPageToCanvas(page, 2.0);
      if (!canvas) continue;
      preprocessCanvasForOcr(canvas);

      const result = await worker.recognize(canvas);
      const pageText = result.data.text || '';
      combinedOcrText += `\n--- Page ${pageNum} ---\n` + pageText;
      pageOcrResults.push({
        page: pageNum,
        text: pageText,
        confidence: result.data.confidence || 0
      });
      totalConfidence += (result.data.confidence || 0);
    }

    const pageTexts = pageOcrResults.map(r => r.text);
    const avgConfidence = pageOcrResults.length > 0 ? Math.round(totalConfidence / pageOcrResults.length) : 0;

    // Check if recognized text contains Index-II deed markers
    if (combinedOcrText.includes('दस्त') || combinedOcrText.includes('नोंदणी') || combinedOcrText.includes('मोबदला') || combinedOcrText.includes('खरेदी') || combinedOcrText.includes('Index')) {
      const parsedRecords = parseIgrIndex2Text(combinedOcrText, fileName, pageTexts);
      return parsedRecords.map(rec => {
        const parserScore = rec._confidenceScore || 0;
        const parserCertainty = rec._extractionCertainty || 'UNCERTAIN';

        // Calibrated Composite Certainty:
        // Must satisfy BOTH Tesseract character recognition confidence AND parser extraction sanity
        const isCompositeHigh = (avgConfidence >= 80 && parserScore >= 80 && parserCertainty === 'HIGH');
        const isCompositeMedium = (!isCompositeHigh && avgConfidence >= 55 && parserScore >= 50 && parserCertainty !== 'UNCERTAIN');
        const compositeCertainty = isCompositeHigh ? 'HIGH' : isCompositeMedium ? 'MEDIUM' : 'UNCERTAIN';
        const isLowConfidence = avgConfidence < 60 || parserScore < 60 || compositeCertainty === 'UNCERTAIN';

        return {
          ...rec,
          _extractionSource: 'LOCAL_WASM_OCR',
          _ocrStatus: 'OCR_SUCCESS',
          _ocrEngine: 'Tesseract.js (mar+eng Offline WASM)',
          _ocrConfidence: avgConfidence,
          _ocrCertainty: compositeCertainty,
          _extractionCertainty: compositeCertainty,
          _isLowConfidenceOcr: isLowConfidence,
          _ocrAdvisory: isLowConfidence ? 'Advisory: Low OCR confidence or incomplete deed field extraction. Please verify against physical registered deed.' : null,
          _rawText: combinedOcrText.trim(),
          _ocrTextSnippet: combinedOcrText.slice(0, 300),
          _pageCount: numPages,
          _pagesScanned: pageOcrResults.length
        };
      });
    }

    // Generic scanned PDF OCR record (split page-by-page without fabricating party/docno fields)
    return pageOcrResults.map((pr, idx) => ({
      docno: '',
      registrationdate: '',
      docname: `Scanned Page ${pr.page} (OCR Processed)`,
      sroname: '',
      consideration_amt: 0,
      marketvalue: 0,
      stampdutypaid: 0,
      registrationfees: 0,
      sellerparty: '',
      purchaserparty: '',
      propertydescription: pr.text.trim().slice(0, 1000) || 'Scanned page processed via local OCR. Low textual contrast detected.',
      source_file: fileName,
      source_sheet: 'Scanned_PDF_OCR',
      _extractionSource: 'LOCAL_WASM_OCR',
      _extractionStatus: pr.text.trim() ? 'SUCCESS' : 'INCOMPLETE',
      _ocrStatus: 'OCR_SUCCESS',
      _ocrEngine: 'Tesseract.js (mar+eng Offline WASM)',
      _ocrConfidence: Math.round(pr.confidence || avgConfidence),
      _ocrCertainty: (pr.confidence || avgConfidence) >= 70 && pr.text.trim().length > 20 ? 'MEDIUM' : 'UNCERTAIN',
      _extractionCertainty: (pr.confidence || avgConfidence) >= 70 && pr.text.trim().length > 20 ? 'MEDIUM' : 'UNCERTAIN',
      _isLowConfidenceOcr: (pr.confidence || avgConfidence) < 60,
      _rawText: pr.text.trim(),
      _sourcePage: pr.page,
      _deedIndex: idx + 1,
      _pageCount: numPages,
      _pagesScanned: pageOcrResults.length
    }));
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    console.warn('Scanned PDF OCR failed:', err);
    return [{
      docno: '',
      registrationdate: '',
      docname: 'Scanned Document (OCR Failed/Unavailable)',
      sroname: '',
      consideration_amt: 0,
      marketvalue: 0,
      stampdutypaid: 0,
      registrationfees: 0,
      sellerparty: '',
      purchaserparty: '',
      propertydescription: `This PDF (${fileName}, ${numPages} page${numPages > 1 ? 's' : ''}) appears to be a scanned image with no embedded digital text layer. OCR fallback failed or language data was unavailable: ${err.message}`,
      source_file: fileName,
      source_sheet: 'Scanned_PDF',
      _extractionStatus: 'SCANNED_NEEDS_OCR',
      _extractionCertainty: 'UNCERTAIN',
      _isWarning: true,
      _pageCount: numPages,
      _pagesScanned: pageOcrResults.length
    }];
  }
}
