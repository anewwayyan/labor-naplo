'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeParameterName } = require('../src/lib/parameter-normalizer');
test('Hungarian and English glucose aliases normalize identically', () => {
  const expected=normalizeParameterName('Glükóz');
  for(const value of ['glukoz','GLUCOSE','vércukor','serum glucose']) assert.equal(normalizeParameterName(value),expected,value);
});
test('punctuation, spaces and accents normalize consistently', () => {
  assert.equal(normalizeParameterName('Gamma-GT'),'gammagt');
  assert.equal(normalizeParameterName('gamma GT'),'gammagt');
  assert.equal(normalizeParameterName('C-reaktív protein'),'creaktivprotein');
});
test('similar but distinct analytes remain distinct', () => {
  assert.notEqual(normalizeParameterName('Összbilirubin'),normalizeParameterName('Direkt bilirubin'));
  assert.notEqual(normalizeParameterName('ASAT (GOT)'),normalizeParameterName('ALAT (GPT)'));
});
test('empty input produces an empty key', () => assert.equal(normalizeParameterName(''),''));
