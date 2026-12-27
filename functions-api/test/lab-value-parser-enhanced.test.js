'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { extractLabCandidates } = require('../src/lib/lab-value-parser-enhanced');

test('removes trailing unselected OCR markers from plain-text parameter names', () => {
  const result = extractLabCandidates({
    pages: [{ pageNumber: 1, lines: [
      { content: 'Glükóz :unselected' },
      { content: 'Eredmény: 5,5 mmol/L' }
    ] }]
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].rawParameterName, 'Glükóz');
  assert.equal(result[0].rawValue, '5,5');
  assert.equal(result[0].unit, 'mmol/L');
});

test('removes trailing unselected OCR markers from table parameter names', () => {
  const cells = [
    { rowIndex: 0, columnIndex: 0, content: 'Vizsgálat' },
    { rowIndex: 0, columnIndex: 1, content: 'Eredmény' },
    { rowIndex: 0, columnIndex: 2, content: 'Egység' },
    { rowIndex: 1, columnIndex: 0, content: 'Fehérvérsejt szám :unselected' },
    { rowIndex: 1, columnIndex: 1, content: '8,90' },
    { rowIndex: 1, columnIndex: 2, content: 'G/L' }
  ];
  const result = extractLabCandidates({
    pages: [{ pageNumber: 1, lines: [] }],
    tables: [{ boundingRegions: [{ pageNumber: 1 }], cells }]
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].rawParameterName, 'Fehérvérsejt szám');
  assert.equal(result[0].rawValue, '8,90');
  assert.equal(result[0].unit, 'G/L');
});

test('extracts structured results from separate OCR lines', () => {
  const lines = [
    'Glükóz', 'Eredmény: 5,5 mmol/L', 'Referencia: 3,9-5,6 mmol/L',
    'Koleszterin', 'Eredmény: 3,3 mmol/L', 'Referencia: < 5,2 mmol/L',
    'CRP', 'Eredmény: 10 mg/L', 'Referencia: < 5 mg/L',
    'TSH', 'Eredmény: 1,5 mIU/L', 'Referencia: > 0,4 és < 4,0 mIU/L',
    'Hemoglobin', 'Eredmény: 140 g/L', 'Referencia: > 120 g/L'
  ];
  const result = extractLabCandidates({
    pages: [{ pageNumber: 1, lines: lines.map(content => ({ content, boundingRegions: [] })) }]
  });

  assert.equal(result.length, 5);
  assert.deepEqual(result.map(x => x.rawParameterName), ['Glükóz', 'Koleszterin', 'CRP', 'TSH', 'Hemoglobin']);
  assert.deepEqual(result.map(x => x.rawValue), ['5,5', '3,3', '10', '1,5', '140']);
  assert.deepEqual(result.map(x => x.unit), ['mmol/L', 'mmol/L', 'mg/L', 'mIU/L', 'g/L']);
  assert.deepEqual(result.map(x => x.isAbnormal), [false, false, true, false, false]);
  assert.deepEqual(result.map(x => x.referenceLow), [3.9, null, null, 0.4, 120]);
  assert.deepEqual(result.map(x => x.referenceHigh), [5.6, 5.2, 5, 4, null]);
});


test('recognizes reference headers with and without a hyphen or space', () => {
  const makeTable = header => {
    const cell = (rowIndex, columnIndex, content) => ({ rowIndex, columnIndex, content });
    return { boundingRegions: [{ pageNumber: 1 }], cells: [
      cell(0, 0, 'Vizsgálat'), cell(0, 1, 'Eredmény'),
      cell(0, 2, 'Mértékegység'), cell(0, 3, header),
      cell(1, 0, 'Glükóz'), cell(1, 1, '5,5'),
      cell(1, 2, 'mmol/L'), cell(1, 3, '3,9–5,6')
    ] };
  };
  for (const header of ['Referencia-tartomány', 'Referenciatartomány', 'Referencia tartomány']) {
    const result = extractLabCandidates({ pages: [{ pageNumber: 1, lines: [] }], tables: [makeTable(header)] });
    assert.equal(result.length, 1, header);
    assert.equal(result[0].referenceRange, '3,9–5,6', header);
    assert.equal(result[0].referenceLow, 3.9, header);
    assert.equal(result[0].referenceHigh, 5.6, header);
  }
});

test('recognizes a detached Referenciatartomány OCR line', () => {
  const result = extractLabCandidates({ pages: [{ pageNumber: 1, lines: [
    { content: 'Glükóz 5,5 mmol/L' },
    { content: 'Referenciatartomány: 3,9–5,6 mmol/L' }
  ] }] });
  assert.equal(result.length, 1);
  assert.equal(result[0].referenceRange, '3,9–5,6');
});

test('ignores report headings and metadata', () => {
  const result = extractLabCandidates({
    pages: [{ pageNumber: 1, lines: ['Laboratóriumi lelet', 'Vizsgálati eredmények', 'Mintavétel dátuma']
      .map(content => ({ content, boundingRegions: [] })) }]
  });
  assert.equal(result.length, 0);
});

test('preserves conventional one-line laboratory rows', () => {
  const result = extractLabCandidates({
    pages: [{ pageNumber: 1, lines: [{ content: 'CRP 10 mg/L', boundingRegions: [] }] }]
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].rawParameterName, 'CRP');
  assert.equal(result[0].parsedNumericValue, 10);
});


test('does not attach a distant reference line to an unrelated earlier result', () => {
  const line = (content, top) => ({
    content,
    boundingRegions: [{ polygon: [1, top, 4, top, 4, top + 0.2, 1, top + 0.2] }]
  });
  const result = extractLabCandidates({
    pages: [{ pageNumber: 1, lines: [
      line('Glükóz 5.1 mmol/L', 1),
      line('Koleszterin 4.6 mmol/L', 4),
      line('Referencia: < 5.2 mmol/L', 6)
    ] }]
  });
  assert.equal(result.length, 2);
  assert.equal(result[0].referenceRange, null);
  assert.equal(result[1].referenceRange, null);
});

test('does not overwrite an inline reference with a detached reference line', () => {
  const result = extractLabCandidates({
    pages: [{ pageNumber: 1, lines: [
      { content: 'Glükóz 5.1 mmol/L 3.9-5.6' },
      { content: 'Referencia: < 5.0 mmol/L' }
    ] }]
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].referenceRange, '3.9–5.6');
  assert.equal(result[0].isAbnormal, false);
});

test('keeps inclusive and exclusive reference boundaries distinct', () => {
  const result = extractLabCandidates({
    pages: [{ pageNumber: 1, lines: [
      { content: 'Test A 5 mmol/L' },
      { content: 'Referencia: < 5' },
      { content: 'Test B 5 mmol/L' },
      { content: 'Referencia: ≤ 5' },
      { content: 'Test C 5 mmol/L' },
      { content: 'Referencia: > 5' },
      { content: 'Test D 5 mmol/L' },
      { content: 'Referencia: ≥ 5' }
    ] }]
  });
  assert.deepEqual(result.map(item => item.isAbnormal), [true, false, true, false]);
});

test('does not lose a separate reference value when OCR inserts a blank line', () => {
  const result = extractLabCandidates({
    pages: [{ pageNumber: 1, lines: [
      { content: 'Glükóz 5.1 mmol/L' },
      { content: 'Referencia' },
      { content: '' },
      { content: '3.9-5.6 mmol/L' }
    ] }]
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].referenceRange, '3.9–5.6');
});


test('extracts results from a real table with separate name, value, unit and reference columns', () => {
  const cell = (rowIndex, columnIndex, content) => ({
    rowIndex, columnIndex, content,
    boundingRegions: [{ pageNumber: 1, polygon: [columnIndex, rowIndex, columnIndex + 0.8, rowIndex, columnIndex + 0.8, rowIndex + 0.15, columnIndex, rowIndex + 0.15] }]
  });
  const cells = [
    cell(0, 0, 'Vizsgálat'), cell(0, 1, 'Eredmény'),
    cell(0, 2, 'Mértékegység'), cell(0, 3, 'Referencia'),
    cell(1, 0, 'Glükóz'), cell(1, 1, '5,5'), cell(1, 2, 'mmol/L'), cell(1, 3, '3,9–5,6'),
    cell(2, 0, 'Koleszterin'), cell(2, 1, '3,3'), cell(2, 2, 'mmol/L'), cell(2, 3, '< 5,2'),
    cell(3, 0, 'CRP'), cell(3, 1, '10'), cell(3, 2, 'mg/L'), cell(3, 3, '< 5'),
    cell(4, 0, 'TSH'), cell(4, 1, '1,5'), cell(4, 2, 'mIU/L'), cell(4, 3, '> 0,4 és < 4,0'),
    cell(5, 0, 'Hemoglobin'), cell(5, 1, '140'), cell(5, 2, 'g/L'), cell(5, 3, '> 120')
  ];
  const result = extractLabCandidates({
    pages: [{ pageNumber: 1, lines: [] }],
    tables: [{ rowCount: 6, columnCount: 4, boundingRegions: [{ pageNumber: 1 }], cells }]
  });

  assert.deepEqual(result.map(x => x.rawParameterName), ['Glükóz', 'Koleszterin', 'CRP', 'TSH', 'Hemoglobin']);
  assert.deepEqual(result.map(x => x.rawValue), ['5,5', '3,3', '10', '1,5', '140']);
  assert.deepEqual(result.map(x => x.unit), ['mmol/L', 'mmol/L', 'mg/L', 'mIU/L', 'g/L']);
  assert.deepEqual(result.map(x => x.referenceLow), [3.9, null, null, 0.4, 120]);
  assert.deepEqual(result.map(x => x.referenceHigh), [5.6, 5.2, 5, 4, null]);
  assert.deepEqual(result.map(x => x.isAbnormal), [false, false, true, false, false]);
});

test('extracts a headerless table by identifying the numeric result column', () => {
  const cells = [
    { rowIndex: 0, columnIndex: 0, content: 'Ferritin' },
    { rowIndex: 0, columnIndex: 1, content: '42' },
    { rowIndex: 0, columnIndex: 2, content: 'ng/mL' },
    { rowIndex: 0, columnIndex: 3, content: '15–150' }
  ];
  const result = extractLabCandidates({
    pages: [{ pageNumber: 1, lines: [] }],
    tables: [{ boundingRegions: [{ pageNumber: 1 }], cells }]
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].rawParameterName, 'Ferritin');
  assert.equal(result[0].rawValue, '42');
  assert.equal(result[0].unit, 'ng/mL');
  assert.equal(result[0].referenceRange, '15–150');
});


test('extracts eGFR value from a merged name-and-result table cell', () => {
  const cells = [
    { rowIndex: 0, columnIndex: 0, rowSpan: 2, content: 'Vizsgálat' },
    { rowIndex: 0, columnIndex: 1, content: 'LELET' },
    { rowIndex: 1, columnIndex: 1, content: 'Mért érték' },
    { rowIndex: 1, columnIndex: 2, content: 'Egység' },
    { rowIndex: 1, columnIndex: 3, content: 'Referencia-tartomány' },
    { rowIndex: 2, columnIndex: 0, columnSpan: 2, content: 'eGFR-EPI (ml/min/1.73m2) 63' },
    { rowIndex: 2, columnIndex: 2, content: 'mL/min' },
    { rowIndex: 2, columnIndex: 3, content: '90' }
  ];
  const result = extractLabCandidates({
    pages: [{ pageNumber: 1, lines: [] }],
    tables: [{ boundingRegions: [{ pageNumber: 1 }], cells }]
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].rawParameterName, 'eGFR-EPI');
  assert.equal(result[0].rawValue, '63');
  assert.equal(result[0].unit, 'mL/min');
  assert.equal(result[0].referenceRange, '90');
});

test('normalizes OCR-dropped micro sign for creatinine table unit', () => {
  const cells = [
    { rowIndex: 0, columnIndex: 0, content: 'Vizsgálat' },
    { rowIndex: 0, columnIndex: 1, content: 'Eredmény' },
    { rowIndex: 0, columnIndex: 2, content: 'Egység' },
    { rowIndex: 0, columnIndex: 3, content: 'Referencia' },
    { rowIndex: 1, columnIndex: 0, content: 'Szérum kreatinin' },
    { rowIndex: 1, columnIndex: 1, content: '126' },
    { rowIndex: 1, columnIndex: 2, content: 'mol/L' },
    { rowIndex: 1, columnIndex: 3, content: '49 - 104' }
  ];
  const result = extractLabCandidates({
    pages: [{ pageNumber: 1, lines: [] }],
    tables: [{ boundingRegions: [{ pageNumber: 1 }], cells }]
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].unit, 'µmol/L');
});

test('ignores versioned technical report identifiers on one or multiple pages', () => {
  const footer = '001027682:E42_20260227-46-116317805-ZxVk2 (ver .: 4)';
  const cases = [
    {
      pages: [{ pageNumber: 1, lines: [
        { content: 'Glükóz 5,5 mmol/L', boundingRegions: [] },
        { content: footer, boundingRegions: [] }
      ] }],
      expectedNames: ['Glükóz'],
      expectedValues: ['5,5']
    },
    {
      pages: [
        { pageNumber: 1, lines: [
          { content: 'Glükóz 5,5 mmol/L', boundingRegions: [] },
          { content: footer, boundingRegions: [] }
        ] },
        { pageNumber: 2, lines: [
          { content: 'CRP 2 mg/L', boundingRegions: [] },
          { content: footer, boundingRegions: [] }
        ] }
      ],
      expectedNames: ['Glükóz', 'CRP'],
      expectedValues: ['5,5', '2']
    }
  ];

  for (const scenario of cases) {
    const result = extractLabCandidates({ pages: scenario.pages });
    assert.deepEqual(result.map(item => item.rawParameterName), scenario.expectedNames);
    assert.deepEqual(result.map(item => item.rawValue), scenario.expectedValues);
    assert.equal(result.some(item => item.rawParameterName.includes('001027682')), false);
    assert.equal(result.some(item => item.rawValue === '4'), false);
  }
});

test('ignores city and date footer lines', () => {
  const result = extractLabCandidates({
    pages: [{ pageNumber: 1, lines: [
      { content: 'Budapest, 2025. 01. 08.', boundingRegions: [] }
    ] }]
  });
  assert.equal(result.length, 0);
});


test('normalizes leading report bullets so the same test name deduplicates', () => {
  const result = extractLabCandidates({
    pages: [{ pageNumber: 1, lines: [
      { content: '-Fehérvérsejtszám', boundingRegions: [] },
      { content: 'Eredmény: 8.90 G/L', boundingRegions: [] },
      { content: '- Fehérvérsejtszám', boundingRegions: [] },
      { content: 'Eredmény: 8.90 G/L', boundingRegions: [] },
      { content: 'Fehérvérsejtszám', boundingRegions: [] },
      { content: 'Eredmény: 8.90 G/L', boundingRegions: [] }
    ] }]
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].rawParameterName, 'Fehérvérsejtszám');
});


test('prefers the structured eGFR table result over its duplicate OCR text line', () => {
  const cells = [
    { rowIndex: 0, columnIndex: 0, rowSpan: 2, content: 'Vizsgálat' },
    { rowIndex: 0, columnIndex: 1, content: 'LELET' },
    { rowIndex: 1, columnIndex: 1, content: 'Mért érték' },
    { rowIndex: 1, columnIndex: 2, content: 'Egység' },
    { rowIndex: 1, columnIndex: 3, content: 'Referencia-tartomány' },
    { rowIndex: 2, columnIndex: 0, columnSpan: 2, content: 'eGFR-EPI (ml/min/1.73m2) 63' },
    { rowIndex: 2, columnIndex: 2, content: 'mL/min' },
    { rowIndex: 2, columnIndex: 3, content: '90' }
  ];
  const result = extractLabCandidates({
    pages: [{
      pageNumber: 1,
      lines: [
        { content: 'Vizsgálat neveEredményMértékegységReferencia-tartomány', boundingRegions: [] },
        { content: 'eGFR-EPI (ml/min/1.73m2) 63', boundingRegions: [] }
      ]
    }],
    tables: [{ boundingRegions: [{ pageNumber: 1 }], cells }]
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].rawParameterName, 'eGFR-EPI');
  assert.equal(result[0].rawValue, '63');
  assert.equal(result[0].unit, 'mL/min');
  assert.equal(result[0].referenceRange, '90');
});


test('extracts one-sided open reference intervals without inventing a missing bound', () => {
  const cells = [
    { rowIndex: 0, columnIndex: 0, content: 'Vizsgálat' },
    { rowIndex: 0, columnIndex: 1, content: 'Eredmény' },
    { rowIndex: 0, columnIndex: 2, content: 'Egység' },
    { rowIndex: 0, columnIndex: 3, content: 'Referencia' },
    { rowIndex: 1, columnIndex: 0, content: 'HDL-koleszterin' },
    { rowIndex: 1, columnIndex: 1, content: '1,04' },
    { rowIndex: 1, columnIndex: 2, content: 'mmol/L' },
    { rowIndex: 1, columnIndex: 3, content: '1,03 -' },
    { rowIndex: 2, columnIndex: 0, content: 'eGFR' },
    { rowIndex: 2, columnIndex: 1, content: '78' },
    { rowIndex: 2, columnIndex: 2, content: 'mL/min' },
    { rowIndex: 2, columnIndex: 3, content: '90 -' }
  ];
  const result = extractLabCandidates({
    pages: [{ pageNumber: 1, lines: [] }],
    tables: [{ boundingRegions: [{ pageNumber: 1 }], cells }]
  });
  assert.equal(result.length, 2);
  assert.equal(result[0].referenceLow, 1.03);
  assert.equal(result[0].referenceHigh, null);
  assert.equal(result[0].isAbnormal, false);
  assert.equal(result[1].referenceLow, 90);
  assert.equal(result[1].referenceHigh, null);
  assert.equal(result[1].isAbnormal, true);
});

test('does not mix an abnormal-status cell into the reference interval', () => {
  const cell = (rowIndex, columnIndex, content) => ({
    rowIndex, columnIndex, content,
    boundingRegions: [{ pageNumber: 1 }]
  });
  const cells = [
    cell(0, 2, 'Vizsgálat'),
    cell(0, 3, 'Eredmény'),
    cell(0, 4, 'Minősítés'),
    cell(0, 5, 'Referenciatartomány'),
    cell(1, 2, 'EGFR-EPI'),
    cell(1, 3, '77'),
    cell(1, 4, 'alacsony'),
    cell(1, 5, '> 90 ml/min/1.73 m2'),
    cell(1, 6, 'VALIDÁLT')
  ];
  const result = extractLabCandidates({
    pages: [{ pageNumber: 1, lines: [] }],
    tables: [{ rowCount: 2, columnCount: 7, boundingRegions: [{ pageNumber: 1 }], cells }]
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].rawParameterName, 'eGFR-EPI');
  assert.equal(result[0].parsedNumericValue, 77);
  assert.equal(result[0].referenceRange, '>90');
  assert.equal(result[0].referenceLow, 90);
  assert.equal(result[0].referenceHigh, null);
  assert.equal(result[0].isAbnormal, true);
});

test('reassembles reference intervals split across adjacent OCR table cells', () => {
  const cell = (rowIndex, columnIndex, content) => ({
    rowIndex, columnIndex, content,
    boundingRegions: [{ pageNumber: 1 }]
  });
  const cells = [
    cell(0, 0, 'Vizsgálat'), cell(0, 1, 'Mért érték'), cell(0, 2, 'Egység'),
    cell(0, 5, 'Referencia-tartomány'), cell(0, 6, 'Kód'), cell(0, 7, 'Pont'),
    cell(1, 0, '- Fehérvérsejt szám'), cell(1, 1, '8.90'), cell(1, 2, 'G/L'),
    cell(1, 3, '4.50'), cell(1, 4, '-\n:unselected:'), cell(1, 5, '11.00'),
    cell(1, 6, '28014'), cell(1, 7, '150'),
    cell(2, 0, '- Lymphocyta %'), cell(2, 1, '44.80'), cell(2, 2, '%'),
    cell(2, 3, '20.00'), cell(2, 4, '-\n:unselected:'), cell(2, 5, '40.00'),
    cell(3, 0, '- Hemoglobin'), cell(3, 1, '166.0'), cell(3, 2, 'g/L'),
    cell(3, 3, '130.0'), cell(3, 4, '-'), cell(3, 5, '165.0'),
    cell(4, 0, 'GPT (ALAT)'), cell(4, 1, '77'), cell(4, 2, 'U/L'),
    cell(4, 3, '5'), cell(4, 4, '-'), cell(4, 5, '45')
  ];
  const result = extractLabCandidates({
    pages: [{ pageNumber: 1, lines: [] }],
    tables: [{ rowCount: 5, columnCount: 8, boundingRegions: [{ pageNumber: 1 }], cells }]
  });

  assert.deepEqual(result.map(item => item.referenceRange), ['4.50–11.00', '20.00–40.00', '130.0–165.0', '5–45']);
  assert.deepEqual(result.map(item => item.referenceLow), [4.5, 20, 130, 5]);
  assert.deepEqual(result.map(item => item.referenceHigh), [11, 40, 165, 45]);
  assert.deepEqual(result.map(item => item.isAbnormal), [false, true, true, true]);
});

test('does not infer a sample date from an identifier or report issue footer', () => {
  const { extractSampleDate } = require('../src/lib/lab-value-parser-enhanced');
  assert.equal(extractSampleDate({ pages: [{ lines: [
    { content: '20250108-137' },
    { content: 'Budapest, 2025. 01. 08.' }
  ] }] }), null);
});

test('extracts a sample date only when it is associated with a sample-collection label', () => {
  const { extractSampleDate } = require('../src/lib/lab-value-parser-enhanced');
  assert.equal(extractSampleDate({ pages: [{ lines: [
    { content: 'Lelet kiállításának dátuma: 2026. december 11.' },
    { content: 'Mintavétel: 2026. december 10.' }
  ] }] }), '2026-12-10');
  assert.equal(extractSampleDate({ pages: [{ lines: [
    { content: 'Mintavétel dátuma' },
    { content: '2026. 12. 17. 08:42' }
  ] }] }), '2026-12-17');
  assert.equal(extractSampleDate({ pages: [{ lines: [
    { content: 'Lelet dátuma: 2026.12.10.' }
  ] }] }), null);
});


test('filters addresses, phone numbers, document labels and technical identifiers as parameter names', () => {
  const invalidNames = [
    '1183 Budapest, Thököly út',
    '1045 Budapest IV., Virág utca',
    '+36 1 234 5678',
    'Generálás időpontja',
    'Létrehozás dátuma',
    'Kiadás időpontja',
    '(NNGYK',
    '001027682:E42 20260227-46-116317805-ZxVk',
    '001027682_E42_20260227_46_116317805_ZxVk'
  ];
  for (const name of invalidNames) {
    const lines = [
      { content: name },
      { content: 'Eredmény: 12 mmol/L' }
    ];
    const result = extractLabCandidates({ pages: [{ pageNumber: 1, lines }] });
    assert.equal(result.length, 0, `Unexpected candidate from metadata: ${name}`);
  }
});

test('skips address and phone metadata blocks in the real OCR line order', () => {
  const lines = [
    'Vizsgálat neve',
    'Cím',
    'Eredmény',
    '1183',
    'Mértékegység',
    'Budapest Thököly út 3',
    'Referencia-tartomány',
    'Vizsgálat neve',
    'Lakcím',
    'Eredmény',
    '1045',
    'Mértékegység',
    'Budapest IV. Virág utca',
    'Referencia-tartomány',
    'Vizsgálat neve',
    '(telefon) +36',
    'Eredmény',
    '1',
    'Mértékegység',
    '297 12 10/146',
    'Vizsgálat neve',
    '(telefon)',
    'Eredmény',
    '20',
    'Mértékegység',
    '482 34 25',
    'Vizsgálat neve',
    '001027682:E42_20260227-46-116317805-ZxVk2',
    'Eredmény',
    'Mértékegység',
    '4'
  ];
  const result = extractLabCandidates({
    pages: [{ pageNumber: 1, lines: lines.map(content => ({ content, boundingRegions: [] })) }]
  });
  assert.deepEqual(result, []);
});

test('keeps genuine parameter names containing digits or punctuation', () => {
  const result = extractLabCandidates({ pages: [{ pageNumber: 1, lines: [
    { content: '25-OH D-vitamin 32 ng/mL' },
    { content: 'HbA1c 5.4 %' },
    { content: 'T3 1.2 nmol/L' }
  ] }] });
  assert.deepEqual(result.map(item => item.rawParameterName), ['25-OH D-vitamin', 'HbA1c', 'T3']);
});
