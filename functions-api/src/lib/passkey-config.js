'use strict';

function getWebAuthnConfig() {
  const rpID = (process.env.WEBAUTHN_RP_ID || '').trim().toLowerCase();
  const rpName = (process.env.WEBAUTHN_RP_NAME || 'Leletke').trim();
  const origin = (process.env.WEBAUTHN_ORIGIN || '').trim();

  if (
    !rpID || rpID.includes('://') || rpID.includes('/') ||
    rpID.length > 253 || !rpID.split('.').every((label) => label.length > 0 && label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)) ||
    !rpName || rpName.length > 64
  ) {
    const error = new Error('WEBAUTHN_RP_ID and WEBAUTHN_RP_NAME must be configured correctly.');
    error.code = 'WEBAUTHN_NOT_CONFIGURED';
    throw error;
  }

  let parsedOrigin;
  try { parsedOrigin = new URL(origin); } catch {
    const error = new Error('WEBAUTHN_ORIGIN must be an absolute HTTPS origin.');
    error.code = 'WEBAUTHN_NOT_CONFIGURED';
    throw error;
  }

  if (
    parsedOrigin.protocol !== 'https:' || parsedOrigin.origin !== origin ||
    parsedOrigin.username || parsedOrigin.password || parsedOrigin.pathname !== '/' ||
    parsedOrigin.search || parsedOrigin.hash ||
    (parsedOrigin.hostname !== rpID && !parsedOrigin.hostname.endsWith('.' + rpID))
  ) {
    const error = new Error('WEBAUTHN_ORIGIN must be an HTTPS origin on WEBAUTHN_RP_ID.');
    error.code = 'WEBAUTHN_NOT_CONFIGURED';
    throw error;
  }
  return { rpID, rpName, origin };
}

module.exports = { getWebAuthnConfig };
