/**
 * test_person_profile_aggregator.js
 *
 * Regression & accuracy suite for cross-file Unified Person Aggregation:
 * - Multi-file heterogeneous ingestion (Property Deeds + CSV Contacts + Payment Ledger + Text Mentions)
 * - Multilingual matching (English <-> Marathi transliteration, honorifics, middle names)
 * - Anti-collision safeguards (different middle names or different first/last names stay isolated)
 * - Consolidated contacts, properties, roles, financials, and file provenance
 */

import assert from 'assert';
import {
  isPersonNameColumn,
  splitPartyNames,
  personNamesMatch,
  extractMatchedPeople,
  buildPersonProfile
} from './src/utils/personAggregator.js';
import { formatExcelSerialDate, extractFlatNo, enrichRow } from './src/utils/propertyParser.js';
import { colIndexToExcelLetter, registerOriginalFile, getOriginalFile, clearOriginalFiles } from './src/utils/originalFileRegistry.js';

console.log('================================================================');
console.log('👤 RUNNING UNIFIED PERSON AGGREGATOR & CROSS-FILE DOSSIER SUITE');
console.log('================================================================\n');

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    fn();
    console.log(`✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ FAIL: ${name}`);
    console.error(err);
    failed++;
  }
}

runTest('isPersonNameColumn identifies property & generic person headers and skips metadata', () => {
  assert.strictEqual(isPersonNameColumn('sellerparty'), true);
  assert.strictEqual(isPersonNameColumn('purchaserparty'), true);
  assert.strictEqual(isPersonNameColumn('Customer Name'), true);
  assert.strictEqual(isPersonNameColumn('Name'), true);
  assert.strictEqual(isPersonNameColumn('Employee'), true);
  assert.strictEqual(isPersonNameColumn('नाव'), true);
  assert.strictEqual(isPersonNameColumn('docno'), false);
  assert.strictEqual(isPersonNameColumn('source_file'), false);
  assert.strictEqual(isPersonNameColumn('society'), false);
  assert.strictEqual(isPersonNameColumn('consideration_amt'), false);
});

runTest('splitPartyNames separates numbered/semicolon parties cleanly', () => {
  const parts = splitPartyNames('1) Swapnil Dattatray Moze; 2) Sunita Moze');
  assert.deepStrictEqual(parts, ['Swapnil Dattatray Moze', 'Sunita Moze']);

  const marathiParts = splitPartyNames('1. श्री. स्वप्नील मोझे\n2. अनिता मोझे');
  assert.deepStrictEqual(marathiParts, ['श्री. स्वप्नील मोझे', 'अनिता मोझे']);
});

runTest('personNamesMatch supports English/Marathi/middle-name variants and rejects collisions', () => {
  assert.strictEqual(personNamesMatch('Shri. Swapnil Dattatray Moze', 'Swapnil Moze'), true);
  assert.strictEqual(personNamesMatch('श्री. स्वप्नील मोझे', 'Swapnil Moze'), true);
  assert.strictEqual(personNamesMatch('Swapnil D. Moze', 'Swapnil Dattatray Moze'), true);
  // Different middle names must NOT collide
  assert.strictEqual(personNamesMatch('Swapnil Suresh Moze', 'Swapnil Dattatray Moze'), false);
  // Different first or last names must NOT collide
  assert.strictEqual(personNamesMatch('Rajesh Moze', 'Swapnil Moze'), false);
  assert.strictEqual(personNamesMatch('Swapnil Kulkarni', 'Swapnil Moze'), false);
});

// Multi-file heterogeneous test dataset
const multiFileDataset = [
  {
    docno: '4102',
    docname: 'Sale Deed',
    registrationdate: '14/02/2022',
    society: 'Pride Aashiyana',
    flat_no: '304',
    consideration_amt: 5200000,
    stampdutypaid: 312000,
    sellerparty: 'ABC Developers Pvt Ltd',
    purchaserparty: 'Swapnil Moze',
    source_file: 'Deeds_2022.xlsx',
    source_sheet: 'Haveli'
  },
  {
    docno: '8821',
    docname: 'खरेदीखत',
    registrationdate: '19/08/2023',
    society: 'Kumar Primavera',
    flat_no: 'B-501',
    consideration_amt: 7500000,
    stampdutypaid: 450000,
    sellerparty: '1) Rajesh Patil; 2) श्री. स्वप्नील दत्तात्रय मोझे',
    purchaserparty: 'Anjali Deshmukh',
    source_file: 'Deeds_2023.xlsx',
    source_sheet: 'Pune'
  },
  {
    Name: 'Swapnil Dattatray Moze',
    Phone: '+91 98220 55443',
    Email: 'swapnil.moze@example.com',
    Address: 'Plot 14, Baner Road, Pune 411045',
    PAN: 'ABCPM1234K',
    Occupation: 'Architect',
    source_file: 'Contacts_CRM.csv',
    source_sheet: 'Sheet1'
  },
  {
    'Customer Name': 'Swapnil Moze',
    Amount: '250000',
    Payment_Mode: 'RTGS',
    Bank: 'HDFC Bank',
    Status: 'Cleared',
    Registration_Date: '05/09/2023',
    source_file: 'Payments_Ledger.xlsx',
    source_sheet: 'Collections'
  },
  // Non-matching distractors
  {
    docno: '9911',
    docname: 'Sale Deed',
    registrationdate: '10/10/2023',
    society: 'Pride Aashiyana',
    flat_no: '101',
    consideration_amt: 4000000,
    sellerparty: 'XYZ Builders',
    purchaserparty: 'Rajesh Moze',
    source_file: 'Deeds_2023.xlsx',
    source_sheet: 'Pune'
  },
  {
    Name: 'Swapnil Kulkarni',
    Phone: '9900011122',
    source_file: 'Contacts_CRM.csv',
    source_sheet: 'Sheet1'
  }
];

runTest('extractMatchedPeople highlights Swapnil Moze with accurate counts and files', () => {
  const people = extractMatchedPeople(multiFileDataset, 'Swapnil Moze');
  assert.strictEqual(people.length, 1, `Expected 1 unified Swapnil Moze profile chip, got ${people.length}`);
  assert.strictEqual(people[0].displayName, 'Swapnil Moze');
  assert.strictEqual(people[0].recordCount, 4);
  assert.strictEqual(people[0].fileCount, 4);

  // Single-token surname lookup should offer all distinct Moze individuals
  const surnameMatches = extractMatchedPeople(multiFileDataset, 'Moze');
  assert.strictEqual(surnameMatches.length, 2, 'Surname query should show both Swapnil Moze and Rajesh Moze');
});

runTest('buildPersonProfile gathers ALL info for Swapnil Moze across all 4 uploaded files in one place', () => {
  const profile = buildPersonProfile(multiFileDataset, 'Swapnil Moze');
  assert.ok(profile, 'Profile should compile');

  // Must match all 4 Swapnil Moze records and exclude Rajesh Moze & Swapnil Kulkarni
  assert.strictEqual(profile.totalRecords, 4, `Expected 4 records across 4 files, got ${profile.totalRecords}`);
  assert.strictEqual(profile.totalFiles, 4, `Expected 4 unique source files, got ${profile.totalFiles}`);

  // Contacts & IDs extracted from CRM CSV
  assert.strictEqual(profile.contacts.phones.length, 1);
  assert.strictEqual(profile.contacts.phones[0].value, '+91 98220 55443');
  assert.strictEqual(profile.contacts.phones[0].sourceFile, 'Contacts_CRM.csv');

  assert.strictEqual(profile.contacts.emails.length, 1);
  assert.strictEqual(profile.contacts.emails[0].value, 'swapnil.moze@example.com');

  assert.strictEqual(profile.contacts.addresses.length, 1);
  assert.ok(profile.contacts.addresses[0].value.includes('Baner Road'));

  assert.strictEqual(profile.contacts.ids.length, 1);
  assert.strictEqual(profile.contacts.ids[0].value, 'ABCPM1234K');

  // Properties & Property Financials from Deed Excel files
  assert.strictEqual(profile.properties.length, 2);
  assert.strictEqual(profile.financials.totalPurchaseValue, 5200000);
  assert.strictEqual(profile.financials.totalSaleValue, 7500000);
  assert.strictEqual(profile.financials.totalTransactionValue, 12700000);
  assert.strictEqual(profile.financials.totalStampDuty, 762000);

  // Generic ledger amount aggregated from Payments_Ledger.xlsx
  assert.strictEqual(profile.financials.genericTotals.length, 1);
  assert.strictEqual(profile.financials.genericTotals[0].total, 250000);

  // Extra facts preserved (Occupation, Payment_Mode, Bank, Status)
  const factLabels = profile.otherFacts.map(f => f.label.toLowerCase());
  assert.ok(factLabels.includes('occupation'));
  assert.ok(factLabels.includes('bank'));

  // Marathi variant captured in nameVariants
  assert.ok(profile.nameVariants.some(v => v.includes('स्वप्नील')));
});

runTest('formatExcelSerialDate converts raw Excel numeric dates accurately without corrupting standard dates', () => {
  assert.strictEqual(formatExcelSerialDate(41852.00011574074), '01/08/2014');
  assert.strictEqual(formatExcelSerialDate('41674.00011574074'), '04/02/2014');
  assert.strictEqual(formatExcelSerialDate('28/11/2014'), '28/11/2014');

  const enriched = enrichRow({
    docno: '12934',
    registrationdate: 41852.00011574074,
    propertydescription: '503 PRIDE ASHIYANA',
    sellerparty: 'IDBI BANK LTD PUNE',
    purchaserparty: 'DEEPAKBALURAMBANSAL'
  });
  assert.strictEqual(enriched.registrationdate, '01/08/2014');
  assert.strictEqual(enriched.flat_no, '503');
  assert.strictEqual(extractFlatNo('B-204 AEROPOLIS'), 'B-204');
  assert.strictEqual(extractFlatNo('2024 Pride Aashiyana'), '');
});

runTest('originalFileRegistry tracks Excel column letters, rows, and clears safely', () => {
  assert.strictEqual(colIndexToExcelLetter(0), 'A');
  assert.strictEqual(colIndexToExcelLetter(4), 'E');
  assert.strictEqual(colIndexToExcelLetter(26), 'AA');

  registerOriginalFile('SearchResult3 (14).xls', {
    kind: 'spreadsheet',
    sheets: { Sheet1: { startRow: 1, headers: ['DocNo', 'Seller'], rows: [['DocNo', 'Seller'], ['12934', 'IDBI']] } }
  });
  const stored = getOriginalFile('SearchResult3 (14).xls');
  assert.ok(stored && stored.sheets.Sheet1.rows.length === 2);
  clearOriginalFiles();
  assert.strictEqual(getOriginalFile('SearchResult3 (14).xls'), null);
});

console.log('\n================================================================');
console.log(`🎯 PERSON AGGREGATOR SUITE COMPLETE: ${passed}/${passed + failed} PASSED`);
console.log('================================================================');

if (failed > 0) {
  process.exit(1);
}
