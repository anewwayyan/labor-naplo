'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  buildSessionCookie,
  getCookie,
  hasTrustedOrigin,
  requiresOriginCheck
} = require('../src/lib/sessions');

function request(headers = {}, method = 'GET') {
  return {
    method,
    headers: {
      get(name) {
        return headers[name.toLowerCase()] ?? null;
      }
    }
  };
}

test('builds a host-only secure HttpOnly seven-day cookie', () => {
  const cookie = buildSessionCookie('a'.repeat(43));
  assert.equal(SESSION_TTL_SECONDS, 604800);
  assert.match(cookie, new RegExp('^' + SESSION_COOKIE_NAME + '='));
  assert.match(cookie, /; Max-Age=604800;/);
  assert.match(cookie, /; Path=\//);
  assert.match(cookie, /; Secure/);
  assert.match(cookie, /; HttpOnly/);
  assert.match(cookie, /; SameSite=Lax/);
  assert.doesNotMatch(cookie, /Domain=/i);
});

test('reads only a well-formed session cookie', () => {
  const token = 'A'.repeat(43);
  const req = request({ cookie: 'other=value; ' + SESSION_COOKIE_NAME + '=' + token });
  assert.equal(getCookie(req), token);
  assert.equal(getCookie(request({ cookie: SESSION_COOKIE_NAME + '=invalid' })), null);
});

test('accepts both first-party Leletke origins and rejects other origins', () => {
  assert.equal(hasTrustedOrigin(request({ origin: 'https://leletke.hu' }, 'POST')), true);
  assert.equal(hasTrustedOrigin(request({ origin: 'https://www.leletke.hu' }, 'POST')), true);
  assert.equal(hasTrustedOrigin(request({ origin: 'http://www.leletke.hu' }, 'POST')), false);
  assert.equal(hasTrustedOrigin(request({ origin: 'https://evil.example' }, 'POST')), false);
  assert.equal(requiresOriginCheck(request({}, 'POST')), true);
  assert.equal(requiresOriginCheck(request({}, 'GET')), false);
});
