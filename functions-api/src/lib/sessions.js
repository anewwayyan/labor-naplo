'use strict';

const crypto = require('node:crypto');
const { withSystemDatabaseContext } = require('./database');

const SESSION_COOKIE_NAME = '__Host-leletke_session';
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const TRUSTED_APP_ORIGIN = 'https://leletke.hu';
const TRUSTED_APP_ORIGINS = new Set([
  TRUSTED_APP_ORIGIN,
  'https://www.leletke.hu'
]);
const SESSION_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

function hashValue(value) {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function hashSessionToken(token) {
  if (typeof token !== 'string' || !SESSION_TOKEN_RE.test(token)) return null;
  return crypto.createHash('sha256').update(token, 'ascii').digest();
}

function getCookie(request, name = SESSION_COOKIE_NAME) {
  const header = request?.headers?.get?.('cookie') || '';
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    const value = part.slice(separator + 1).trim();
    return SESSION_TOKEN_RE.test(value) ? value : null;
  }
  return null;
}

function hasTrustedOrigin(request) {
  const origin = request?.headers?.get?.('origin');
  return typeof origin === 'string' && TRUSTED_APP_ORIGINS.has(origin);
}

function requiresOriginCheck(request) {
  return !['GET', 'HEAD', 'OPTIONS'].includes(String(request?.method || '').toUpperCase());
}

function getClientIpHash(request) {
  // Azure App Service appends the connecting client address to this header.
  // Use the right-most value rather than a client-supplied left-most entry.
  const forwarded = request?.headers?.get?.('x-forwarded-for') || '';
  const values = forwarded.split(',').map(value => value.trim()).filter(Boolean);
  const address = values.length ? values[values.length - 1] : 'unknown';
  return hashValue(address);
}

function buildSessionCookie(token, maxAge = SESSION_TTL_SECONDS) {
  const safeToken = token || '';
  return SESSION_COOKIE_NAME + '=' + safeToken +
    '; Max-Age=' + String(maxAge) +
    '; Path=/; Secure; HttpOnly; SameSite=Lax';
}

async function createAppSession(user) {
  if (!user || !user.tenantId || !user.userId) {
    throw new TypeError('A verified passkey owner is required to create a session.');
  }

  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(token, 'ascii').digest();
  const result = await withSystemDatabaseContext(({ sql, pool }) =>
    new sql.Request(pool)
      .input('tenantId', sql.UniqueIdentifier, user.tenantId)
      .input('ownerUserId', sql.UniqueIdentifier, user.userId)
      .input('tokenHash', sql.Binary(32), tokenHash)
      .execute('Security.CreateAppSession')
  );

  const row = result.recordset?.[0];
  if (!row?.SessionId || !row?.ExpiresAt) {
    throw new Error('The session store did not confirm session creation.');
  }

  return { token, expiresAt: row.ExpiresAt };
}

async function getAppSession(token) {
  const tokenHash = hashSessionToken(token);
  if (!tokenHash) return null;

  const result = await withSystemDatabaseContext(({ sql, pool }) =>
    new sql.Request(pool)
      .input('tokenHash', sql.Binary(32), tokenHash)
      .execute('Security.GetAppSession')
  );
  const row = result.recordset?.[0];
  if (!row) return null;

  return {
    userId: String(row.OwnerUserId || '').toLowerCase(),
    tenantId: String(row.TenantId || '').toLowerCase(),
    authMethod: 'passkey'
  };
}

async function revokeAppSession(token) {
  const tokenHash = hashSessionToken(token);
  if (!tokenHash) return false;

  await withSystemDatabaseContext(({ sql, pool }) =>
    new sql.Request(pool)
      .input('tokenHash', sql.Binary(32), tokenHash)
      .execute('Security.RevokeAppSession')
  );
  return true;
}

async function recordPasskeyAuthenticationAttempt(request) {
  const ipHash = getClientIpHash(request);
  const result = await withSystemDatabaseContext(({ sql, pool }) =>
    new sql.Request(pool)
      .input('ipHash', sql.Binary(32), ipHash)
      .execute('Security.RecordPasskeyAuthenticationAttempt')
  );
  return result.recordset?.[0]?.Allowed === true;
}

module.exports = {
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  TRUSTED_APP_ORIGIN,
  buildSessionCookie,
  createAppSession,
  getAppSession,
  getCookie,
  hasTrustedOrigin,
  recordPasskeyAuthenticationAttempt,
  requiresOriginCheck,
  revokeAppSession
};
