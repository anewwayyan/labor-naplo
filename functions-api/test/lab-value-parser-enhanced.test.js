'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { extractLabCandidates } = require('../src/lib/lab-value-parser-enhanced');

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
