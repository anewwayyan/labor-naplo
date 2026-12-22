'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeParameterName } = require('../src/lib/parameter-normalizer');

test('normalizes spelling variants without translating between languages', () => {
  assert.equal(normalizeParameterName('Glükóz'), 'glukoz');
  assert.equal(normalizeParameterName('glukoz'), 'glukoz');
  assert.equal(normalizeParameterName('GLUCOSE'), 'glucose');
  assert.equal(normalizeParameterName('vércukor'), 'vercukor');
  assert.equal(normalizeParameterName('serum glucose'), 'serumglucose');
});

test('maps distinct glucose aliases to the same canonical parameter through the alias catalog', () => {
  const aliases = new Map([
    ['glukoz', 'Glükóz'],
    ['glucose', 'Glükóz'],
    ['vercukor', 'Glükóz'],
    ['serumglucose', 'Glükóz'],
    ['plasmaglucose', 'Glükóz']
  ]);
  for (const value of ['Glükóz', 'GLUCOSE', 'vércukor', 'serum glucose', 'plasma glucose']) {
    assert.equal(aliases.get(normalizeParameterName(value)), 'Glükóz', value);
  }
});

test('punctuation, spaces and accents normalize consistently', () => {
  assert.equal(normalizeParameterName('Gamma-GT'), 'gammagt');
  assert.equal(normalizeParameterName('gamma GT'), 'gammagt');
  assert.equal(normalizeParameterName('C-reaktív protein'), 'creaktivprotein');
});

test('similar but distinct analytes remain distinct', () => {
  assert.notEqual(normalizeParameterName('Összbilirubin'), normalizeParameterName('Direkt bilirubin'));
  assert.notEqual(normalizeParameterName('ASAT (GOT)'), normalizeParameterName('ALAT (GPT)'));
});

test('empty input produces an empty key', () => {
  assert.equal(normalizeParameterName(''), '');
});
