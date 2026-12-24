import { enrichRow } from './propertyParser.js';
import { parseIgrIndex2Text } from './pdfParser.js';

// In-Browser Image Reader & OCR Extraction Pipeline
export async function parseImageFile(file, options = {}) {
  const { signal = null, onProgress = null } = options;
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
      const dataUrl = e.target.result;
      const img = new Image();
      img.onload = async () => {
        try {
          if (signal?.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
          }

          const width = img.width;
          const height = img.height;
          let detectedText = '';
          let hasNativeOcr = false;
          let ocrConfidence = 0;
          let ocrEngineUsed = 'None';

          // Prepare preprocessed offscreen canvas for higher Marathi/English contrast
          let ocrInput = file;
          if (typeof document !== 'undefined' && width > 0 && height > 0) {
            try {
              const canvas = document.createElement('canvas');
              canvas.width = width;
              canvas.height = height;
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.drawImage(img, 0, 0, width, height);
                const { preprocessCanvasForOcr } = await import('./ocrEngine.js');
                preprocessCanvasForOcr(canvas);
                ocrInput = canvas;
              }
            } catch {
              ocrInput = file;
            }
          }

          // 1. Primary: Local Tesseract.js (Offline WASM) for genuine Marathi & English OCR
          try {
            const { recognizeImage } = await import('./ocrEngine.js');
            const res = await recognizeImage(ocrInput, { languages: 'mar+eng', onProgress, signal });
            if (res.success && res.text && res.text.trim().length > 0) {
              detectedText = res.text.trim();
              ocrConfidence = Math.round(res.confidence || 0);
              hasNativeOcr = true;
              ocrEngineUsed = 'Tesseract.js (mar+eng WASM)';
            }
          } catch (tessErr) {
            if (tessErr?.name === 'AbortError') {
              reject(tessErr);
              return;
            }
            console.warn('Local Tesseract image OCR fallback:', tessErr);
          }

          // 2. Secondary Fallback ONLY when primary Tesseract returned empty text
          if (!detectedText && 'TextDetector' in window) {
            try {
              // @ts-ignore
              const detector = new window.TextDetector();
              const detections = await detector.detect(img);
              if (detections && detections.length > 0) {
                detectedText = detections.map(d => d.rawValue).join(' ').trim();
                hasNativeOcr = true;
                ocrEngineUsed = 'Browser TextDetector';
                ocrConfidence = 60;
              }
            } catch (err) {
              console.warn('Native TextDetector failed on image:', err);
            }
          }

          const dateStr = file.lastModified ? new Date(file.lastModified).toLocaleDateString('en-GB') : '';
          const fileSizeKb = Math.round(file.size / 1024);

          // If detected text contains IGR Index-II deed markers, route through structured parser
          if (detectedText && (detectedText.includes('दस्त') || detectedText.includes('नोंदणी') || detectedText.includes('मोबदला') || detectedText.includes('खरेदी') || detectedText.includes('Index'))) {
            const parsedRecords = parseIgrIndex2Text(detectedText, file.name);
            const finalRows = parsedRecords.map(rec => {
              const parserScore = rec._confidenceScore || 0;
              const parserCertainty = rec._extractionCertainty || 'UNCERTAIN';
              const isCompositeHigh = ocrConfidence >= 80 && parserScore >= 80 && parserCertainty === 'HIGH';
              const isCompositeMedium = !isCompositeHigh && ocrConfidence >= 55 && parserScore >= 50 && parserCertainty !== 'UNCERTAIN';
              const compositeCertainty = isCompositeHigh ? 'HIGH' : isCompositeMedium ? 'MEDIUM' : 'UNCERTAIN';
              const isLowConfidence = ocrConfidence < 60 || parserScore < 60 || compositeCertainty === 'UNCERTAIN';

              return {
                ...rec,
                dimensions: `${width} x ${height} px`,
                file_size: `${fileSizeKb} KB`,
                extracted_ocr_text: detectedText,
                _extractionSource: 'IMAGE_OCR',
                _ocrEngine: ocrEngineUsed,
                _ocrStatus: 'OFFLINE_WASM_OCR_SUCCESS',
                _ocrConfidence: ocrConfidence,
                _ocrCertainty: compositeCertainty,
                _extractionCertainty: compositeCertainty,
                _isLowConfidenceOcr: isLowConfidence,
                _ocrAdvisory: isLowConfidence ? 'Advisory: Low OCR confidence or incomplete deed field extraction. Please verify against physical registered deed.' : null,
                _rawText: detectedText
              };
            });
            resolve(finalRows);
            return;
          }

          // Generic image OCR record without fabricated fields
          const certainty = !detectedText
            ? 'UNCERTAIN'
            : (ocrConfidence >= 75 ? 'HIGH' : ocrConfidence >= 55 ? 'MEDIUM' : 'UNCERTAIN');

          const row = {
            document_title: file.name.replace(/\.[^/.]+$/, '').replace(/_/g, ' '),
            file_type: file.type || 'image/jpeg',
            dimensions: `${width} x ${height} px`,
            file_size: `${fileSizeKb} KB`,
            capture_date: dateStr,
            extracted_ocr_text: detectedText || (hasNativeOcr ? 'No readable text recognized in image.' : 'Offline OCR unavailable or produced empty text.'),
            source_file: file.name,
            source_sheet: 'Image_OCR',
            _extractionSource: 'IMAGE_OCR',
            _ocrEngine: ocrEngineUsed,
            _ocrStatus: hasNativeOcr ? (ocrEngineUsed.includes('Tesseract') ? 'OFFLINE_WASM_OCR_SUCCESS' : 'NATIVE_OCR_SUCCESS') : 'OCR_UNAVAILABLE',
            _ocrConfidence: ocrConfidence,
            _ocrCertainty: certainty,
            _extractionCertainty: certainty,
            _isLowConfidenceOcr: !detectedText || ocrConfidence < 60,
            _extractionStatus: detectedText ? 'SUCCESS' : 'INCOMPLETE',
            _isWarning: !detectedText,
            _rawText: detectedText
          };

          // Traceable filename metadata fallback — explicitly flagged UNCERTAIN
          if (!row.docno) {
            const docMatch = file.name.match(/(?:doc|deed|no|rec)[-_\s]?(\d{4,6})/i);
            if (docMatch) {
              row.docno = docMatch[1];
              row._provenance = 'Inferred from filename (unverified)';
              row._extractionCertainty = 'UNCERTAIN';
              row._fieldConfidence = { docno: 'INFERRED_FROM_FILENAME' };
            }
          }

          resolve([enrichRow(row)]);
        } catch (unexpectedErr) {
          if (unexpectedErr?.name === 'AbortError') {
            reject(unexpectedErr);
          } else {
            resolve([{
              document_title: file.name,
              file_size: `${Math.round(file.size / 1024)} KB`,
              extracted_ocr_text: `Failed to process image ${file.name}: ${unexpectedErr.message}`,
              source_file: file.name,
              source_sheet: 'Image_OCR',
              _ocrStatus: 'FAILED',
              _extractionStatus: 'FAILED',
              _extractionCertainty: 'UNCERTAIN',
              _isWarning: true
            }]);
          }
        }
      };

      img.onerror = () => {
        resolve([{
          document_title: file.name,
          file_size: `${Math.round(file.size / 1024)} KB`,
          extracted_ocr_text: `Corrupt or unreadable image file: ${file.name}`,
          source_file: file.name,
          source_sheet: 'Image_OCR',
          _ocrStatus: 'FAILED',
          _extractionStatus: 'FAILED',
          _extractionCertainty: 'UNCERTAIN',
          _isWarning: true
        }]);
      };

      img.src = dataUrl;
    };

    reader.readAsDataURL(file);
  });
}
