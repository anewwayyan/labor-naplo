'use strict';

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const { getAppSession, getCookie, hasTrustedOrigin, requiresOriginCheck } = require('./sessions');

class UnauthorizedError extends Error {
  constructor(reason = 'TOKEN_REJECTED') {
    super('Unauthorized');
    this.code = 'UNAUTHORIZED';
    this.reason = reason;
  }
}

class AuthConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.code = 'AUTH_CONFIGURATION_ERROR';
  }
}

let validationContextPromise;

function readConfiguration() {
  const tenantSubdomain = (process.env.ENTRA_TENANT_SUBDOMAIN || '').trim().toLowerCase();
  const tenantId = (process.env.ENTRA_TENANT_ID || '').trim();
  const apiClientId = (process.env.ENTRA_API_CLIENT_ID || '').trim();
  const spaClientId = (process.env.ENTRA_SPA_CLIENT_ID || '').trim();
  const requiredScope = (process.env.ENTRA_API_SCOPE || 'access_as_user').trim();

  if (!/^[a-z0-9-]+$/.test(tenantSubdomain)) {
    throw new AuthConfigurationError('ENTRA_TENANT_SUBDOMAIN is missing or invalid.');
  }
  if (!GUID_RE.test(tenantId)) {
    throw new AuthConfigurationError('ENTRA_TENANT_ID is missing or invalid.');
  }
  if (!GUID_RE.test(apiClientId)) {
    throw new AuthConfigurationError('ENTRA_API_CLIENT_ID is missing or invalid.');
  }
  if (!GUID_RE.test(spaClientId)) {
    throw new AuthConfigurationError('ENTRA_SPA_CLIENT_ID is missing or invalid.');
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(requiredScope)) {
    throw new AuthConfigurationError('ENTRA_API_SCOPE is invalid.');
  }

  return {
    tenantSubdomain,
    tenantId: tenantId.toLowerCase(),
    apiClientId: apiClientId.toLowerCase(),
    spaClientId: spaClientId.toLowerCase(),
    requiredScope
  };
}

async function getValidationContext() {
  if (!validationContextPromise) {
    validationContextPromise = (async () => {
      const config = readConfiguration();
      const tenantHost = `${config.tenantSubdomain}.ciamlogin.com`;
      const tenantIdHost = `${config.tenantId}.ciamlogin.com`;
      const trustedCiamHosts = new Set([tenantHost, tenantIdHost]);
      const metadataUrl = `https://${tenantHost}/${config.tenantId}/v2.0/.well-known/openid-configuration`;

      let metadataResponse;
      try {
        metadataResponse = await fetch(metadataUrl, {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(10000)
        });
      } catch {
        throw new AuthConfigurationError('Could not download the External ID OpenID configuration.');
      }

      if (!metadataResponse.ok) {
        throw new AuthConfigurationError(`External ID metadata returned HTTP ${metadataResponse.status}.`);
      }

      let metadata;
      try {
        metadata = await metadataResponse.json();
      } catch {
        throw new AuthConfigurationError('External ID metadata was not valid JSON.');
      }

      if (typeof metadata.issuer !== 'string' || typeof metadata.jwks_uri !== 'string') {
        throw new AuthConfigurationError('The External ID metadata is missing issuer or jwks_uri.');
      }

      let issuerUrl;
      let jwksUrl;
      try {
        issuerUrl = new URL(metadata.issuer);
        jwksUrl = new URL(metadata.jwks_uri);
      } catch {
        throw new AuthConfigurationError('The External ID metadata contains an invalid issuer or jwks_uri URL.');
      }

      const expectedIssuerPath = `/${config.tenantId}/v2.0`;
      if (
        issuerUrl.protocol !== 'https:' ||
        !trustedCiamHosts.has(issuerUrl.hostname) ||
        issuerUrl.pathname.replace(/\/+$/, '') !== expectedIssuerPath ||
        issuerUrl.search || issuerUrl.hash
      ) {
        throw new AuthConfigurationError('The External ID metadata issuer does not match the configured tenant.');
      }
      if (
        jwksUrl.protocol !== 'https:' ||
        !trustedCiamHosts.has(jwksUrl.hostname) ||
        jwksUrl.username || jwksUrl.password || jwksUrl.search || jwksUrl.hash
      ) {
        throw new AuthConfigurationError('The External ID signing-key URL is not trusted.');
      }

      const { createRemoteJWKSet } = await import('jose');
      const jwks = createRemoteJWKSet(jwksUrl);

      return { ...config, issuer: metadata.issuer, jwks };
    })().catch((error) => {
      validationContextPromise = undefined;
      throw error;
    });
  }

  return validationContextPromise;
}

function getBearerToken(request) {
  const header =
    request.headers.get('authorization') ||
    request.headers.get('x-labornaplo-authorization') ||
    '';
  if (!header) return null;
  const match = /^Bearer\s+([^\s]+)$/i.exec(header);
  if (!match) throw new UnauthorizedError('MALFORMED_BEARER_TOKEN');
  return match[1];
}

function getEmailClaim(payload) {
  const candidates = [
    payload.email,
    payload.preferred_username,
    payload.upn,
    Array.isArray(payload.emails) ? payload.emails[0] : null
  ];
  return candidates.find((value) =>
    typeof value === 'string' &&
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
  )?.trim() || null;
}

async function authenticateRequest(request) {
  const token = getBearerToken(request);

  if (token) {
    const context = await getValidationContext();

    let payload;
    try {
      const { jwtVerify } = await import('jose');
      ({ payload } = await jwtVerify(token, context.jwks, {
        algorithms: ['RS256'],
        issuer: context.issuer,
        audience: context.apiClientId,
        clockTolerance: 5
      }));
    } catch {
      throw new UnauthorizedError('JWT_VERIFICATION_FAILED');
    }

    const tenantId = String(payload.tid || '').toLowerCase();
    const callingClientId = String(payload.azp || payload.appid || '').toLowerCase();
    const scopes = typeof payload.scp === 'string' ? payload.scp.split(/\s+/) : [];
    const userId = typeof payload.oid === 'string' ? payload.oid.toLowerCase() : '';

    if (tenantId !== context.tenantId) throw new UnauthorizedError('TENANT_ID_MISMATCH');
    if (callingClientId !== context.spaClientId) throw new UnauthorizedError('CALLING_CLIENT_MISMATCH');
    if (!scopes.includes(context.requiredScope)) throw new UnauthorizedError('REQUIRED_SCOPE_MISSING');
    if (!GUID_RE.test(userId)) throw new UnauthorizedError('USER_OBJECT_ID_MISSING_OR_INVALID');

    return {
      userId,
      tenantId: context.tenantId,
      email: getEmailClaim(payload),
      scopes,
      authMethod: 'entra'
    };
  }

  const sessionToken = getCookie(request);
  if (!sessionToken) throw new UnauthorizedError('MISSING_BEARER_TOKEN');

  if (requiresOriginCheck(request) && !hasTrustedOrigin(request)) {
    throw new UnauthorizedError('SESSION_ORIGIN_MISMATCH');
  }

  const user = await getAppSession(sessionToken);
  if (!user || !GUID_RE.test(user.userId) || !GUID_RE.test(user.tenantId)) {
    throw new UnauthorizedError('SESSION_REJECTED');
  }

  return {
    userId: user.userId,
    tenantId: user.tenantId,
    email: null,
    scopes: [],
    authMethod: 'passkey'
  };
}

module.exports = {
  authenticateRequest,
  UnauthorizedError,
  AuthConfigurationError
};
