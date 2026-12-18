'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLabLine, extractLabCandidates, toNumber } = require('../src/lib/lab-value-parser');

test('parses Hungarian laboratory result, unit and reference interval', () => {
  const item = parseLabLine('Glükóz 5,1 mmol/L 3,9 - 6,1', 1);
  assert.equal(item.rawParameterName, 'Glükóz');
  assert.equal(item.parsedNumericValue, 5.1);
  assert.equal(item.unit, 'mmol/L');
  assert.equal(item.referenceLow, 3.9);
  assert.equal(item.referenceHigh, 6.1);
  assert.equal(item.isAbnormal, false);
});

test('marks a numeric value outside the supplied reference interval', () => {
  const item = parseLabLine('Koleszterin 7,2 mmol/L 3,0-5,2', 2);
  assert.equal(item.isAbnormal, true);
});

test('keeps non-numeric result text instead of coercing it to zero', () => {
  const item = parseLabLine('Vércsoport A pozitív', 1);
  assert.equal(item, null);
  assert.equal(toNumber('<0,1'), null);
});

test('ignores duplicate OCR lines and preserves source page', () => {
  const items = extractLabCandidates({
    pages: [{
      pageNumber: 1,
      lines: [
        { content: 'Glükóz 5,1 mmol/L 3,9 - 6,1' },
        { content: 'Glükóz 5,1 mmol/L 3,9 - 6,1' }
      ]
    }]
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].sourcePageNumber, 1);
});

test('does not treat the L in mg/L as a low-result flag', () => {
  const item = parseLabLine('CRP 2 mg/L 0-5', 1);
  assert.equal(item.unit, 'mg/L');
  assert.equal(item.isAbnormal, false);
});

test('recognizes a standalone high flag after the unit', () => {
  const item = parseLabLine('CRP 8 mg/L 0-5 H', 1);
  assert.equal(item.unit, 'mg/L');
  assert.equal(item.isAbnormal, true);
});

test('ignores collection date and report metadata lines', () => {
  assert.equal(parseLabLine('Mintavétel dátuma 2026-11-26', 1), null);
  assert.equal(parseLabLine('Leletszám 123456', 1), null);
});

test('parses exclusive and inclusive inequality reference limits', () => {
  const below = parseLabLine('Koleszterin 4,6 mmol/L <5', 1);
  assert.equal(below.referenceRange, '<5');
  assert.equal(below.referenceHigh, 5);
  assert.equal(below.isAbnormal, false);

  const above = parseLabLine('Hemoglobin 145 g/L >120', 1);
  assert.equal(above.referenceRange, '>120');
  assert.equal(above.referenceLow, 120);
  assert.equal(above.isAbnormal, false);

  assert.equal(parseLabLine('Koleszterin 5 mmol/L <5', 1).isAbnormal, true);
  assert.equal(parseLabLine('Hemoglobin 120 g/L >120', 1).isAbnormal, true);
});

test('normalizes a hyphen reference interval to an en dash', () => {
  const item = parseLabLine('Glükóz 5,1 mmol/L 4-5', 1);
  assert.equal(item.referenceRange, '4–5');
  assert.equal(item.isAbnormal, true);
});

test('normalizes suffix inequality reference limits to prefix form', () => {
  const cases = [
    ['Koleszterin 4,6 mmol/L 5<', '>5', 5, null, true],
    ['Hemoglobin 145 g/L 120>', '<120', null, 120, true],
    ['Glükóz 5,1 mmol/L 5≤', '≥5', 5, null, false],
    ['Glükóz 4,9 mmol/L 5≥', '≤5', null, 5, false],
    ['Glükóz 5 mmol/L 5<', '>5', 5, null, true],
    ['Hemoglobin 120 g/L 120>', '<120', null, 120, true]
  ];
  for (const [line, expectedRange, expectedLow, expectedHigh, expectedAbnormal] of cases) {
    const item = parseLabLine(line, 1);
    assert.equal(item.referenceRange, expectedRange);
    assert.equal(item.referenceLow, expectedLow);
    assert.equal(item.referenceHigh, expectedHigh);
    assert.equal(item.isAbnormal, expectedAbnormal);
  }
});


test('attaches a separate Referencia line to the preceding laboratory result', () => {
  const items = extractLabCandidates({
    pages: [{
      pageNumber: 1,
      lines: [
        { content: 'Glükóz 5.1 mmol/L' },
        { content: 'Referencia: 3.9 -5.6 mmol/L' },
        { content: 'Koleszterin 4.6 mmol/L' },
        { content: 'Referencia: < 5.2 mmol/L' },
        { content: 'CRP 8 mg/L' },
        { content: 'Referencia: < 5 mg/L' }
      ]
    }]
  });
  assert.equal(items.length, 3);
  assert.equal(items[0].rawParameterName, 'Glükóz');
  assert.equal(items[0].referenceRange, '3.9–5.6');
  assert.equal(items[0].referenceLow, 3.9);
  assert.equal(items[0].referenceHigh, 5.6);
  assert.equal(items[0].isAbnormal, false);
  assert.equal(items[1].referenceRange, '<5.2');
  assert.equal(items[1].referenceHigh, 5.2);
  assert.equal(items[2].referenceRange, '<5');
  assert.equal(items[2].isAbnormal, true);
});

test('attaches compound inequality reference ranges without creating a result row', () => {
  const items = extractLabCandidates({
    pages: [{
      pageNumber: 1,
      lines: [
        { content: 'TSH 2.1 mIU/L' },
        { content: 'Referencia: > 0.4 és < 4.0 mIU/L' }
      ]
    }]
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].referenceLow, 0.4);
  assert.equal(items[0].referenceHigh, 4);
  assert.equal(items[0].isAbnormal, false);
});

test('does not attach a standalone reference line across page boundaries', () => {
  const items = extractLabCandidates({
    pages: [
      { pageNumber: 1, lines: [{ content: 'Glükóz 5.1 mmol/L' }] },
      { pageNumber: 2, lines: [{ content: 'Referencia: 3.9-5.6 mmol/L' }] }
    ]
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].referenceRange, null);
});


test('extracts an open-ended lower reference bound from an inline result row', () => {
  const { parseLabLine } = require('../src/lib/lab-value-parser');
  const item = parseLabLine('HDL-koleszterin 1,04 mmol/L 1,03 -', 1);
  assert.equal(item.referenceRange, '1.03 –');
  assert.equal(item.referenceLow, 1.03);
  assert.equal(item.referenceHigh, null);
  assert.equal(item.isAbnormal, false);
});

test('removes standalone asterisks from units without changing result values', () => {
  const egfr = parseLabLine('eGFR 63 * mL/min', 1);
  assert.equal(egfr.rawValue, '63');
  assert.equal(egfr.parsedNumericValue, 63);
  assert.equal(egfr.unit, 'ml/min');

  const triglycerides = parseLabLine('Triglicerid 3.11 * mmol/L', 1);
  assert.equal(triglycerides.rawValue, '3.11');
  assert.equal(triglycerides.parsedNumericValue, 3.11);
  assert.equal(triglycerides.unit, 'mmol/L');

  const normal = parseLabLine('Glükóz 5.2 mmol/L', 1);
  assert.equal(normal.unit, 'mmol/L');
});

test('normalizes eGFR units with and without the 1.73 m2 body-surface-area suffix', () => {
  const withSuffix = parseLabLine('eGFR 77 ml/min/1.73 m2', 1);
  assert.equal(withSuffix.rawValue, '77');
  assert.equal(withSuffix.unit, 'ml/min');

  const withoutSuffix = parseLabLine('eGFR 63 mL/min', 1);
  assert.equal(withoutSuffix.rawValue, '63');
  assert.equal(withoutSuffix.unit, 'ml/min');

  // Do not normalize the same unit text for unrelated laboratory tests.
  const unrelated = parseLabLine('Másik vizsgálat 63 mL/min', 1);
  assert.equal(unrelated.unit, 'mL/min');
});

test('corrects OCR pmol/L to µmol/L only for serum iron', () => {
  const serumIron = parseLabLine('Szérum vas 18 pmol/L', 1);
  assert.equal(serumIron.rawValue, '18');
  assert.equal(serumIron.parsedNumericValue, 18);
  assert.equal(serumIron.unit, 'µmol/L');

  const ironWithoutSerumPrefix = parseLabLine('Vas 18 pmol/L', 1);
  assert.equal(ironWithoutSerumPrefix.unit, 'µmol/L');

  // pmol/L is a valid unit for other analytes and must not be rewritten.
  const unrelated = parseLabLine('Másik vizsgálat 18 pmol/L', 1);
  assert.equal(unrelated.unit, 'pmol/L');

  // Correctly spelled micro-units remain unchanged.
  const alreadyCorrect = parseLabLine('Szérum vas 18 µmol/L', 1);
  assert.equal(alreadyCorrect.unit, 'µmol/L');
});

test('rejects OCR-split address, telephone and report identifier fragments as analyte names', () => {
  const { isNonParameterName } = require('../src/lib/lab-value-parser');

  assert.equal(parseLabLine('(1183 Budapest, Thököly út 3', 1), null);
  assert.equal(parseLabLine('.Tel . 297-12-10 Fax 29', 1), null);
  assert.equal(parseLabLine('001027682:E42_20260227-46-116317805-ZxVk2 4', 1), null);

  assert.equal(isNonParameterName('(1183 Budapest, Thököly út'), true);
  assert.equal(isNonParameterName('.Tel .'), true);
  assert.equal(isNonParameterName('001027682:E42_20260227-46-116317805-ZxVk2'), true);
  assert.equal(parseLabLine('Triglicerid 3.11 mmol/L', 1).rawParameterName, 'Triglicerid');
});
