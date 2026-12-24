import { cleanParty, getSkeleton, getRowSearchBlob, matchConcatenatedTokens } from './searchLogic.js';
import { formatINR } from './propertyParser.js';

const NON_PERSON_COLUMN_REGEX = /^(source_file|source_sheet|docno|doc_no|documentno|docname|doc_name|documentname|sroname|sro_name|srocode|sro_code|areaname|area_name|society|project|building|wing|flat_no|flatno|survey_no|carpet_sqft|rate_per_sqft|registrationdate|registration_date|dateofexecution|consideration_amt|consideration|marketvalue|market_value|stampdutypaid|registrationfees|propertydescription|property_description|internaldocumentnumber|micrno|bank_type|party_code|status|row_id|column_\d+)$/i;

const PERSON_COLUMN_REGEX = /(seller|purchaser|buyer|party|partydetails|person|customer|client|employee|applicant|member|owner|tenant|beneficiary|contact[_\s]?name|payee|signatory|executant|claimant|vendor|licensor|licensee|mortgagor|mortgagee|donor|donee|allottee|developer|नाव|पक्षकार|देणारा|घेणारा|^name$|^full[_\s]?name$|^user[_\s]?name$)/i;

const PHONE_KEY_REGEX = /^(phone|mobile|mob|mobile_no|phone_no|contact|contact_no|telephone|tel|whatsapp|cell|फोन|मोबाईल)/i;
const EMAIL_KEY_REGEX = /^(email|e_mail|mail|email_id)/i;
const ADDRESS_KEY_REGEX = /^(address|addr|location|city|village|town|taluka|district|state|pincode|pin|residence|पत्ता)/i;
const ID_KEY_REGEX = /^(pan|pan_no|aadhar|aadhaar|gst|gstin|emp_id|employee_id|client_id|customer_id|member_id|user_id|id_no|account|account_no|ifsc|license_no|passport)$/i;
const DATE_KEY_REGEX = /(registrationdate|registration_date|date|dob|joining_date|created_at|transaction_date|दिनांक)/i;
const AMOUNT_KEY_REGEX = /^(consideration_amt|marketvalue|stampdutypaid|registrationfees|amount|amt|total|price|value|fee|fees|payment|paid|due|balance|salary|ctc|loan|budget|rent|deposit|cost|मोबदला|बाजारभाव)$/i;

const PLACEHOLDER_PARTY_REGEX = /^(none|n\/a|na|nil|null|—|-|parties per index-ii|allottee per index-ii|extracted via ocr|scanned image \/ ocr required|scanned image \/ ocr incomplete)$/i;

const SKIP_FACT_KEYS = new Set([
  'source_file', 'source_sheet', 'docno', 'doc_no', 'documentno', 'docname', 'doc_name', 'documentname',
  'sellerparty', 'seller_party', 'purchaserparty', 'purchaser_party', 'party1', 'party2', 'partydetails',
  'propertydescription', 'property_description', 'registrationdate', 'registration_date', 'dateofexecution',
  'consideration_amt', 'consideration', 'considerationamt', 'marketvalue', 'market_value', 'stampdutypaid',
  'registrationfees', 'flat_no', 'flatno', 'carpet_sqft', 'rate_per_sqft', 'society', 'sroname', 'sro_name',
  'srocode', 'sro_code', 'areaname', 'area_name', 'internaldocumentnumber', 'micrno', 'party_code',
  'row_id', 'extracted_ocr_text'
]);

/**
 * Determine whether a column key represents a person or party name field.
 */
export function isPersonNameColumn(colName) {
  if (!colName || typeof colName !== 'string') return false;
  const trimmed = colName.trim();
  if (!trimmed || trimmed.startsWith('_')) return false;
  if (NON_PERSON_COLUMN_REGEX.test(trimmed)) return false;
  return PERSON_COLUMN_REGEX.test(trimmed);
}

/**
 * Split multi-party strings (e.g. "1) Swapnil Moze; 2) Rajesh Patil") into clean individual names.
 */
export function splitPartyNames(rawValue) {
  if (rawValue === null || rawValue === undefined) return [];
  const str = String(rawValue).trim();
  if (!str || PLACEHOLDER_PARTY_REGEX.test(str)) return [];

  // Ultra-fast path for single clean names (no semicolons, newlines, numbered markers, or arrows)
  if (
    !str.includes(';') &&
    !str.includes('\n') &&
    !str.includes('|') &&
    !str.includes('->') &&
    !/\(\d+\)|\d+[\.\)]/.test(str) &&
    !str.includes(',')
  ) {
    const cleanSingle = str.replace(/\s+/g, ' ').trim();
    if (cleanSingle.length >= 2 && !/^\d+$/.test(cleanSingle)) {
      return [cleanSingle];
    }
    return [];
  }

  // Split by newlines, semicolons, arrows, numbered markers like "1) " or "(2) ", or commas before honorifics/numbers
  const rawParts = str
    .replace(/\r?\n+/g, ';')
    .replace(/\s*->\s*/g, ';')
    .replace(/(?:^|\s)(?:\(\d+\)|\d+[\.\)])\s+/g, ';')
    .replace(/,\s*(?=(?:श्री|श्रीमती|कै\.|Mr\.?|Mrs\.?|Ms\.?|Shri|Smt|Dr\.?|Adv\.?)\s)/gi, ';')
    .split(/[;|]+/);

  const names = [];
  for (let i = 0; i < rawParts.length; i++) {
    let cleanedDisplay = rawParts[i]
      .replace(/^[\d\.\)\(\-\s]+/, '')
      .replace(/\s*\((?:Seller|Buyer|Purchaser|Owner|Co-Sharer|Partner|PoA|Executant|Claimant)\)\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (
      cleanedDisplay.length >= 2 &&
      !PLACEHOLDER_PARTY_REGEX.test(cleanedDisplay) &&
      !/^\d+$/.test(cleanedDisplay)
    ) {
      names.push(cleanedDisplay);
    }
  }
  return names;
}

/**
 * Produce normalized phonetic token metadata for a person name (supports English & Marathi).
 */
function getNameTokens(name) {
  const cleaned = cleanParty(name);
  if (!cleaned) return [];
  return cleaned
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length > 0)
    .map(word => ({
      word,
      skel: getSkeleton(word)
    }));
}

function tokensMatch(a, b) {
  if (!a || !b) return false;
  if (a.word === b.word) return true;
  if (a.skel && b.skel && a.skel === b.skel) return true;
  if (a.word.length >= 4 && b.word.length >= 4 && (a.word.startsWith(b.word) || b.word.startsWith(a.word))) {
    return true;
  }
  return false;
}

/**
 * Compare two person names across English/Marathi transliteration, honorifics,
 * and optional middle names without colliding conflicting middle names.
 */
export function personNamesMatch(candidateName, targetName, precomputedCandTokens = null, precomputedTargTokens = null) {
  const candTokens = precomputedCandTokens || getNameTokens(candidateName);
  const targTokens = precomputedTargTokens || getNameTokens(targetName);
  if (candTokens.length === 0 || targTokens.length === 0) return false;

  // Single-word target (e.g. searching/selecting a single-token name) OR concatenated full name ("DEEPAKBALURAMBANSAL" <-> "Deepak Bansal")
  if (candTokens.length === 1 && targTokens.length >= 2 && candTokens[0].word.length >= 9) {
    if (matchConcatenatedTokens([candTokens[0].word], targTokens)) return true;
  }
  if (targTokens.length === 1 && candTokens.length >= 2 && targTokens[0].word.length >= 9) {
    if (matchConcatenatedTokens([targTokens[0].word], candTokens)) return true;
  }

  if (targTokens.length === 1) {
    return candTokens.some(ct => tokensMatch(ct, targTokens[0]));
  }
  if (candTokens.length === 1) {
    return targTokens.some(tt => tokensMatch(tt, candTokens[0]));
  }

  // Multi-word names: require first AND last token to match (handles "Swapnil Moze" <-> "Swapnil Dattatray Moze")
  const candFirst = candTokens[0];
  const candLast = candTokens[candTokens.length - 1];
  const targFirst = targTokens[0];
  const targLast = targTokens[targTokens.length - 1];

  const directFirstLast = tokensMatch(candFirst, targFirst) && tokensMatch(candLast, targLast);
  // Also allow "Last, First" inverted order
  const swappedFirstLast = tokensMatch(candFirst, targLast) && tokensMatch(candLast, targFirst);

  if (!directFirstLast && !swappedFirstLast) {
    return false;
  }

  // If BOTH names explicitly contain middle tokens, reject clearly conflicting middle names
  if (directFirstLast && candTokens.length >= 3 && targTokens.length >= 3) {
    const candMid = candTokens[1];
    const targMid = targTokens[1];
    const initialCompatible =
      (candMid.word.length === 1 && targMid.word.startsWith(candMid.word)) ||
      (targMid.word.length === 1 && candMid.word.startsWith(targMid.word));
    if (!initialCompatible && !tokensMatch(candMid, targMid)) {
      return false;
    }
  }

  return true;
}

/**
 * Determine human-readable role of a person in a row based on which column matched.
 */
function inferRoleFromColumn(colName, row) {
  const lower = String(colName || '').toLowerCase();
  if (/seller|party1|executant|licensor|mortgagor|donor|vendor/.test(lower)) {
    return 'Seller / Party 1';
  }
  if (/purchaser|buyer|party2|claimant|licensee|mortgagee|donee|allottee/.test(lower)) {
    return 'Purchaser / Party 2';
  }
  if (/employee|staff/.test(lower)) return 'Employee';
  if (/customer|client/.test(lower)) return 'Customer / Client';
  if (/applicant|member|tenant|owner|beneficiary/.test(lower)) {
    return lower.charAt(0).toUpperCase() + lower.slice(1).replace(/_/g, ' ');
  }
  if (lower === '_text_mention_') return 'Mentioned in Document';
  if (row?.docname) return `Party (${row.docname})`;
  return 'Matched Record';
}

/**
 * Extract canonical person keys present in a row's person columns.
 */
function extractRowPersonEntries(row) {
  if (!row || typeof row !== 'object') return [];
  if (row._personEntriesCache) return row._personEntriesCache;

  const entries = [];
  const keys = Object.keys(row);
  const seenColsLower = new Set();
  const seenPerRow = new Set();

  for (let i = 0; i < keys.length; i++) {
    const col = keys[i];
    if (!isPersonNameColumn(col)) continue;
    const colLow = col.toLowerCase().replace(/[\s_-]+/g, '');
    if (seenColsLower.has(colLow)) continue; // Skip redundant lowercase/clean alias keys
    seenColsLower.add(colLow);
    const val = row[col];
    if (!val) continue;

    const names = splitPartyNames(val);
    for (let j = 0; j < names.length; j++) {
      const display = names[j];
        const norm = cleanParty(display);
        if (!norm) continue;
        const dedupeKey = `${col.toLowerCase()}::${norm}`;
        if (!seenPerRow.has(dedupeKey)) {
          seenPerRow.add(dedupeKey);
          const rawTokens = norm.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
          const skeletonKey = getSkeleton(norm);
          const skelTokens = skeletonKey.split(' ');
          const tokens = rawTokens.map((word, idx) => ({
            word,
            skel: skelTokens[idx] !== undefined ? skelTokens[idx] : getSkeleton(word)
          }));
          const firstLastPair = tokens.length >= 2
            ? [tokens[0].skel, tokens[tokens.length - 1].skel].sort().join('|')
            : (tokens[0]?.skel || '');
          entries.push({
            displayName: display,
            cleanedKey: norm,
            skeletonKey,
            tokens,
            firstLastPair,
            column: col,
            role: inferRoleFromColumn(col, row)
          });
        }
    }
  }

  try {
    Object.defineProperty(row, '_personEntriesCache', {
      value: entries,
      enumerable: false,
      writable: true,
      configurable: true
    });
  } catch {
    row._personEntriesCache = entries;
  }
  return entries;
}

/**
 * Extract clickable matched people from search result rows (or full dataset),
 * prioritizing people matching the user's search query using O(1) indexed phonetic buckets.
 */
export function extractMatchedPeople(rows, queryText = '', maxPeople = 25) {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const cleanQ = cleanParty(queryText || '');
  const qTokens = getNameTokens(queryText || '');
  const hasQuery = qTokens.length > 0;

  // For noisy 1-character broad queries over thousands of rows (e.g. "m" -> 7,500 rows),
  // cap scan to 350 rows so typing remains < 5ms; full >= 2 char queries scan 100% of rows in O(N).
  const maxScanRows = (rows.length > 1500 && (!hasQuery || cleanQ.length < 2)) ? 350 : rows.length;

  const peopleMap = new Map();
  // O(1) secondary lookup bucket by sorted first+last phonetic skeletons (eliminates O(P^2) scans)
  const pairBuckets = new Map();

  for (let r = 0; r < maxScanRows; r++) {
    const row = rows[r];
    const entries = extractRowPersonEntries(row);
    if (entries.length === 0) continue;
    const sourceFile = row.source_file || 'Uploaded File';

    for (let e = 0; e < entries.length; e++) {
      const entry = entries[e];
      const entryTokens = entry.tokens || getNameTokens(entry.displayName);

      // Score relevance to queryText if a search query is active
      let matchesQuery = !hasQuery;
      let relevance = 0;

      if (hasQuery) {
        // Ultra-fast pre-filter before full token matching when searching >= 2 char single/multi terms
        const firstQToken = qTokens[0];
        const mightMatch =
          entry.cleanedKey.includes(cleanQ) ||
          (firstQToken.skel.length >= 2 && entry.skeletonKey.includes(firstQToken.skel)) ||
          entry.cleanedKey.includes(firstQToken.word) ||
          qTokens.some(qt => qt.skel && entry.skeletonKey.includes(qt.skel));

        if (!mightMatch) continue;

        if (personNamesMatch(entry.displayName, queryText, entryTokens, qTokens)) {
          matchesQuery = true;
          relevance = 100;
        } else {
          // Check partial token overlap (e.g. searching surname "Moze" shows "Swapnil Moze", "Rajesh Moze")
          const matchedTokenCount = qTokens.filter(qt =>
            entryTokens.some(et => tokensMatch(et, qt) || et.word.includes(qt.word))
          ).length;
          if (matchedTokenCount === qTokens.length) {
            matchesQuery = true;
            relevance = 85;
          } else if (cleanQ && entry.cleanedKey.includes(cleanQ)) {
            matchesQuery = true;
            relevance = 70;
          }
        }
      }

      if (!matchesQuery) continue;

      // Exact skeleton match first, then O(1) pair-bucket check (only 1-3 candidates typically)
      const exactKey = entry.skeletonKey || entry.cleanedKey;
      let targetGroupKey = peopleMap.has(exactKey) ? exactKey : null;

      if (!targetGroupKey && entry.firstLastPair) {
        const candidateKeys = pairBuckets.get(entry.firstLastPair);
        if (candidateKeys && candidateKeys.length > 0 && candidateKeys.length <= 12) {
          const compatibleKeys = [];
          for (let c = 0; c < candidateKeys.length; c++) {
            const gKey = candidateKeys[c];
            const gVal = peopleMap.get(gKey);
            if (!gVal) continue;
            let allCompat = true;
            for (const v of gVal.variants) {
              if (!personNamesMatch(v, entry.displayName, null, entryTokens)) {
                allCompat = false;
                break;
              }
            }
            if (allCompat) compatibleKeys.push(gKey);
          }
          if (compatibleKeys.length === 1) {
            targetGroupKey = compatibleKeys[0];
          }
        }
      }

      if (!targetGroupKey) {
        targetGroupKey = exactKey;
        peopleMap.set(targetGroupKey, {
          displayName: entry.displayName,
          canonicalKey: entry.cleanedKey,
          variants: new Set([entry.displayName]),
          files: new Set([sourceFile]),
          roles: new Set([entry.role]),
          rowIndices: new Set([r]),
          relevance
        });
        if (entry.firstLastPair) {
          let b = pairBuckets.get(entry.firstLastPair);
          if (!b) {
            b = [];
            pairBuckets.set(entry.firstLastPair, b);
          }
          if (b.length < 16) b.push(targetGroupKey);
        }
      } else {
        const group = peopleMap.get(targetGroupKey);
        group.variants.add(entry.displayName);
        group.files.add(sourceFile);
        group.roles.add(entry.role);
        group.rowIndices.add(r);
        if (relevance > group.relevance) group.relevance = relevance;
        // Prefer English/Latin non-honorific display name for readability
        const currIsDevanagari = /[\u0900-\u097F]/.test(group.displayName);
        const nextIsDevanagari = /[\u0900-\u097F]/.test(entry.displayName);
        if (currIsDevanagari && !nextIsDevanagari) {
          group.displayName = entry.displayName;
          group.canonicalKey = entry.cleanedKey;
        }
      }
    }
  }

  const list = Array.from(peopleMap.values())
    .map(g => ({
      displayName: g.displayName,
      canonicalKey: g.canonicalKey,
      variants: Array.from(g.variants),
      recordCount: g.rowIndices.size,
      fileCount: g.files.size,
      files: Array.from(g.files),
      roles: Array.from(g.roles),
      relevance: g.relevance
    }))
    .sort((a, b) => {
      if (b.relevance !== a.relevance) return b.relevance - a.relevance;
      if (b.recordCount !== a.recordCount) return b.recordCount - a.recordCount;
      return a.displayName.localeCompare(b.displayName);
    });

  return list.slice(0, maxPeople);
}

/**
 * Determine if a row involves the selected person (via person columns or full-row text mention).
 */
export function matchRowToPerson(row, selectedName) {
  if (!row || !selectedName) return null;

  const entries = extractRowPersonEntries(row);
  const matchedEntries = entries.filter(e => personNamesMatch(e.displayName, selectedName));

  if (matchedEntries.length > 0) {
    const roles = Array.from(new Set(matchedEntries.map(m => m.role)));
    return {
      matched: true,
      roles,
      matchedNames: matchedEntries.map(m => m.displayName),
      matchedColumns: Array.from(new Set(matchedEntries.map(m => m.column)))
    };
  }

  // Fallback: check if the person is mentioned inside text fields / generic columns / PDF body
  const targetTokens = getNameTokens(selectedName);
  if (targetTokens.length === 0) return null;

  const blob = getRowSearchBlob(row);
  const allTokensPresent = targetTokens.every(tt =>
    blob.words.some(w => w === tt.word || getSkeleton(w) === tt.skel)
  ) || matchConcatenatedTokens(blob.words, targetTokens);

  if (allTokensPresent) {
    return {
      matched: true,
      roles: [inferRoleFromColumn('_text_mention_', row)],
      matchedNames: [selectedName],
      matchedColumns: ['Document Text']
    };
  }

  return null;
}

function parseSortableDate(dateStr) {
  if (!dateStr || dateStr === '—') return 0;
  const s = String(dateStr).trim();
  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const dt = new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
    return isNaN(dt.getTime()) ? 0 : dt.getTime();
  }
  const dt = new Date(s);
  return isNaN(dt.getTime()) ? 0 : dt.getTime();
}

function cleanDisplayAttributes(row) {
  const keys = Object.keys(row);
  const seenNormalized = new Set();
  const attrs = [];

  // Prioritize original mixed-case headers over generated lowercase aliases
  const sortedKeys = [...keys].sort((a, b) => {
    const aMix = a !== a.toLowerCase();
    const bMix = b !== b.toLowerCase();
    if (aMix && !bMix) return -1;
    if (!aMix && bMix) return 1;
    return 0;
  });

  for (let i = 0; i < sortedKeys.length; i++) {
    const k = sortedKeys[i];
    if (k.startsWith('_') || k === 'source_file' || k === 'source_sheet') continue;
    const val = row[k];
    if (val === undefined || val === null || val === '') continue;

    const normKey = k.toLowerCase().replace(/[\s_\-]+/g, '');
    if (seenNormalized.has(normKey)) continue;
    seenNormalized.add(normKey);

    attrs.push({ key: k, value: val });
  }
  return attrs;
}

/**
 * Compile a unified 360° dossier for `selectedName` across ALL uploaded files in `dataset`.
 */
export function buildPersonProfile(dataset, selectedName) {
  if (!Array.isArray(dataset) || !selectedName) {
    return null;
  }

  const nameVariants = new Set([selectedName]);
  const fileCounts = new Map();
  const roleCounts = new Map();

  const phonesMap = new Map();
  const emailsMap = new Map();
  const addressesMap = new Map();
  const idsMap = new Map();
  const otherFactsMap = new Map();
  const properties = [];
  const propertyKeysSeen = new Set();

  let totalPurchaseValue = 0;
  let totalSaleValue = 0;
  let totalTransactionValue = 0;
  let totalStampDuty = 0;
  let hasPropertyFinancials = false;

  const genericAmountsMap = new Map();
  const records = [];

  for (let i = 0; i < dataset.length; i++) {
    const row = dataset[i];
    const matchInfo = matchRowToPerson(row, selectedName);
    if (!matchInfo) continue;

    const sourceFile = row.source_file || 'Uploaded File';
    const sourceSheet = row.source_sheet || 'Sheet1';

    if (!fileCounts.has(sourceFile)) {
      fileCounts.set(sourceFile, { fileName: sourceFile, count: 0, sheets: new Set() });
    }
    const fc = fileCounts.get(sourceFile);
    fc.count++;
    fc.sheets.add(sourceSheet);

    matchInfo.matchedNames.forEach(n => nameVariants.add(n));
    matchInfo.roles.forEach(role => roleCounts.set(role, (roleCounts.get(role) || 0) + 1));

    const attrs = cleanDisplayAttributes(row);
    let recordDateStr = '';

    for (let a = 0; a < attrs.length; a++) {
      const { key, value } = attrs[a];
      const strVal = String(value).trim();
      const lowerKey = key.toLowerCase();

      if (!recordDateStr && DATE_KEY_REGEX.test(lowerKey) && strVal !== '—') {
        recordDateStr = strVal;
      }

      if (PHONE_KEY_REGEX.test(lowerKey)) {
        const compact = strVal.replace(/[^0-9+]/g, '');
        if (compact.length >= 6 && !phonesMap.has(compact)) {
          phonesMap.set(compact, { value: strVal, sourceFile });
        }
        continue;
      }

      if (EMAIL_KEY_REGEX.test(lowerKey) && strVal.includes('@')) {
        const lowerEmail = strVal.toLowerCase();
        if (!emailsMap.has(lowerEmail)) {
          emailsMap.set(lowerEmail, { value: strVal, sourceFile });
        }
        continue;
      }

      if (ADDRESS_KEY_REGEX.test(lowerKey) && strVal.length > 2) {
        const addrKey = strVal.toLowerCase();
        if (!addressesMap.has(addrKey)) {
          addressesMap.set(addrKey, { value: strVal, sourceFile });
        }
        continue;
      }

      if (ID_KEY_REGEX.test(lowerKey)) {
        const idDedup = `${lowerKey}::${strVal.toLowerCase()}`;
        if (!idsMap.has(idDedup)) {
          idsMap.set(idDedup, { label: key.replace(/_/g, ' '), value: strVal, sourceFile });
        }
        continue;
      }

      // Generic financial column aggregation (for non-property sheets like payments, salaries, loans)
      if (
        AMOUNT_KEY_REGEX.test(lowerKey) &&
        !['consideration_amt', 'marketvalue', 'stampdutypaid', 'registrationfees'].includes(lowerKey)
      ) {
        const num = parseFloat(strVal.replace(/[^0-9.\-]/g, ''));
        if (!isNaN(num) && num !== 0) {
          const aggKey = lowerKey.replace(/[\s_\-]+/g, '');
          if (!genericAmountsMap.has(aggKey)) {
            genericAmountsMap.set(aggKey, { label: key.replace(/_/g, ' '), total: 0, count: 0, files: new Set() });
          }
          const g = genericAmountsMap.get(aggKey);
          g.total += num;
          g.count++;
          g.files.add(sourceFile);
        }
        continue;
      }

      // Other distinctive profile attributes (department, bank, status, occupation, broker, etc.)
      if (
        !SKIP_FACT_KEYS.has(lowerKey) &&
        !isPersonNameColumn(key) &&
        !DATE_KEY_REGEX.test(lowerKey) &&
        strVal !== '—' &&
        strVal.length <= 120
      ) {
        const factKey = `${lowerKey}::${strVal.toLowerCase()}`;
        if (!otherFactsMap.has(factKey) && otherFactsMap.size < 24) {
          otherFactsMap.set(factKey, {
            label: key.replace(/_/g, ' '),
            value: strVal,
            sourceFile
          });
        }
      }
    }

    // Property-specific aggregation
    const isPropRow = Boolean(row.docno || row.society || row.consideration_amt || row.flat_no);
    if (isPropRow) {
      const cons = Number(row.consideration_amt) || 0;
      const stamp = Number(row.stampdutypaid) || 0;
      if (cons > 0 || stamp > 0) {
        hasPropertyFinancials = true;
        totalTransactionValue += cons;
        totalStampDuty += stamp;
        if (matchInfo.roles.some(r => r.includes('Purchaser'))) {
          totalPurchaseValue += cons;
        }
        if (matchInfo.roles.some(r => r.includes('Seller'))) {
          totalSaleValue += cons;
        }
      }

      const propKey = `${row.society || ''}|${row.flat_no || ''}|${row.docno || ''}|${sourceFile}`;
      if ((row.society || row.flat_no || row.docno) && !propertyKeysSeen.has(propKey)) {
        propertyKeysSeen.add(propKey);
        properties.push({
          society: row.society || 'Property Record',
          flat_no: row.flat_no || '',
          carpet_sqft: row.carpet_sqft || 0,
          docno: row.docno || '',
          docname: row.docname || '',
          registrationdate: row.registrationdate || '—',
          consideration_amt: cons,
          roles: matchInfo.roles,
          sourceFile
        });
      }
    }

    records.push({
      row,
      roles: matchInfo.roles,
      matchedColumns: matchInfo.matchedColumns,
      sourceFile,
      sourceSheet,
      dateStr: recordDateStr || row.registrationdate || '',
      sortTimestamp: parseSortableDate(recordDateStr || row.registrationdate || ''),
      attributes: attrs
    });
  }

  // Sort chronological records (newest first when dated, preserving order otherwise)
  records.sort((a, b) => b.sortTimestamp - a.sortTimestamp);

  // Detect whether 2-token query merged records containing distinct middle-name variants (e.g., "Swapnil Dattatray Moze" vs "Swapnil Ramesh Moze")
  const middleVariantsBySkel = new Map();
  for (const v of nameVariants) {
    const toks = getNameTokens(v);
    if (toks.length >= 3) {
      const midTok = toks[1];
      const midKey = midTok.skel || midTok.word;
      if (midTok.word.length > 1 && midKey && !middleVariantsBySkel.has(midKey)) {
        middleVariantsBySkel.set(midKey, v);
      }
    }
  }
  const conflictingMiddleVariants = middleVariantsBySkel.size >= 2
    ? Array.from(middleVariantsBySkel.values())
    : [];

  return {
    displayName: selectedName,
    totalRecords: records.length,
    totalFiles: fileCounts.size,
    hasMiddleNameAmbiguity: conflictingMiddleVariants.length >= 2,
    conflictingMiddleVariants,
    files: Array.from(fileCounts.values()).map(f => ({
      fileName: f.fileName,
      count: f.count,
      sheets: Array.from(f.sheets)
    })),
    nameVariants: Array.from(nameVariants),
    roles: Array.from(roleCounts.entries()).map(([role, count]) => ({ role, count })),
    contacts: {
      phones: Array.from(phonesMap.values()),
      emails: Array.from(emailsMap.values()),
      addresses: Array.from(addressesMap.values()),
      ids: Array.from(idsMap.values())
    },
    properties,
    financials: {
      hasPropertyFinancials,
      totalPurchaseValue,
      totalSaleValue,
      totalTransactionValue,
      totalStampDuty,
      formattedTotalPurchase: formatINR(totalPurchaseValue),
      formattedTotalSale: formatINR(totalSaleValue),
      formattedTotalTransaction: formatINR(totalTransactionValue),
      formattedTotalStampDuty: formatINR(totalStampDuty),
      genericTotals: Array.from(genericAmountsMap.values()).map(g => ({
        label: g.label,
        total: g.total,
        count: g.count,
        files: Array.from(g.files)
      }))
    },
    otherFacts: Array.from(otherFactsMap.values()),
    records
  };
}
