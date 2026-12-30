'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { getWebAuthnConfig } = require('../src/lib/passkey-config');

const keys = ['WEBAUTHN_RP_ID', 'WEBAUTHN_RP_NAME', 'WEBAUTHN_ORIGIN'];
const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));

function restore() {
  for (const key of keys) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
}

test('rejects missing relying-party configuration', () => {
  delete process.env.WEBAUTHN_RP_ID;
  delete process.env.WEBAUTHN_ORIGIN;
  try {
    assert.throws(() => getWebAuthnConfig(), { code: 'WEBAUTHN_NOT_CONFIGURED' });
  } finally { restore(); }
});

test('accepts a matching HTTPS origin and RP ID', () => {
  process.env.WEBAUTHN_RP_ID = 'leletke.hu';
  process.env.WEBAUTHN_RP_NAME = 'Leletke';
  process.env.WEBAUTHN_ORIGIN = 'https://leletke.hu';
  try {
    assert.deepEqual(getWebAuthnConfig(), {
      rpID: 'leletke.hu', rpName: 'Leletke', origin: 'https://leletke.hu'
    });
  } finally { restore(); }
});

test('rejects an origin outside the relying-party domain', () => {
  process.env.WEBAUTHN_RP_ID = 'leletke.hu';
  process.env.WEBAUTHN_RP_NAME = 'Leletke';
  process.env.WEBAUTHN_ORIGIN = 'https://example.com';
  try {
    assert.throws(() => getWebAuthnConfig(), { code: 'WEBAUTHN_NOT_CONFIGURED' });
  } finally { restore(); }
});
