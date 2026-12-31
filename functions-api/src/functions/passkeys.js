'use strict';

const { app } = require('@azure/functions');
const { authenticateRequest, UnauthorizedError, AuthConfigurationError } = require('../lib/auth');
const { withUserDatabaseContext, DatabaseConfigurationError } = require('../lib/database');
const { getWebAuthnConfig } = require('../lib/passkey-config');

const CHALLENGE_TTL_MINUTES = 5;
const MAX_PASSKEYS_PER_USER = 10;
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class PasskeyRequestError extends Error {
  constructor(message, status = 400, code = 'INVALID_PASSKEY_REQUEST') {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function response(status, body) {
  return { status, headers: { 'Cache-Control': 'private, no-store' }, jsonBody: body };
}

async function getWebAuthn() {
  return import('@simplewebauthn/server');
}

async function parseJson(request) {
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('invalid');
    return body;
  } catch {
    throw new PasskeyRequestError('Érvényes JSON-kérés szükséges.');
  }
}

function normalizeDisplayName(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw new PasskeyRequestError('Az eszköz neve szöveg legyen.');
  const normalized = value.trim();
  if (!normalized || normalized.length > 100) {
    throw new PasskeyRequestError('Az eszköz neve legfeljebb 100 karakter lehet.');
  }
  return normalized;
}

function normalizeDisplayEmail(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  return normalized.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
    ? normalized
    : null;
}

function commonError(error, context, operation) {
  if (error instanceof PasskeyRequestError) {
    return response(error.status || 400, { error: error.code, message: error.message });
  }
  if (error instanceof UnauthorizedError || error?.code === 'UNAUTHORIZED') {
    return response(401, { error: 'unauthorized', message: 'Érvényes bejelentkezés szükséges.' });
  }
  if (error instanceof AuthConfigurationError || error?.code === 'AUTH_CONFIGURATION_ERROR') {
    context.error('Leletke passkey authentication configuration error.');
    return response(503, { error: 'authentication_not_configured', message: 'A biztonságos API-hitelesítés beállítása még nem teljes.' });
  }
  if (error instanceof DatabaseConfigurationError || error?.code === 'DATABASE_CONFIGURATION_ERROR') {
    context.error('Leletke passkey database configuration error.');
    return response(503, { error: 'database_not_configured', message: 'Az adatbázis-kapcsolat beállítása még nem teljes.' });
  }
  if (error?.code === 'WEBAUTHN_NOT_CONFIGURED') {
    context.error('Leletke WebAuthn configuration is incomplete.');
    return response(503, { error: 'passkeys_not_configured', message: 'A passkey funkció beállítása még nem teljes.' });
  }
  if (error?.number === 2601 || error?.number === 2627) {
    return response(409, { error: 'passkey_already_registered', message: 'Ez a passkey már hozzá van rendelve egy fiókhoz.' });
  }
  context.error(`Leletke passkey ${operation} failed:`, error?.code || error?.name || 'UNKNOWN');
  return response(503, { error: 'passkey_unavailable', message: 'A passkey művelet jelenleg nem sikerült. Próbáld újra később.' });
}

async function run(request, context, handler) {
  try {
    const user = await authenticateRequest(request);
    return await handler(user);
  } catch (error) {
    return commonError(error, context, 'request');
  }
}

app.http('listPasskeys', {
  methods: ['GET'], authLevel: 'anonymous', route: 'passkeys',
  handler: async (request, context) => run(request, context, async (user) => {
    const result = await withUserDatabaseContext(user, ({ sql, transaction }) =>
      new sql.Request(transaction).query(`
        SELECT PasskeyId AS id, DisplayName AS displayName,
          DeviceType AS deviceType, BackedUp AS backedUp,
          CreatedAt AS createdAt, LastUsedAt AS lastUsedAt
        FROM dbo.UserPasskeys
        ORDER BY CreatedAt DESC;
      `)
    );
    return response(200, { passkeys: result.recordset || [] });
  })
});

app.http('passkeyRegistrationOptions', {
  methods: ['POST'], authLevel: 'anonymous', route: 'passkeys/register/options',
  handler: async (request, context) => run(request, context, async (user) => {
    const config = getWebAuthnConfig();
    const { generateRegistrationOptions } = await getWebAuthn();
    const body = await parseJson(request);
    // The client-supplied email is display metadata only. Account ownership
    // remains bound to the independently authenticated userId and tenantId.
    const displayEmail = user.email || normalizeDisplayEmail(body.email);
    if (!displayEmail) {
      throw new PasskeyRequestError(
        'A passkey létrehozásához add meg a fiók e-mail-címét.',
        400,
        'PASSKEY_EMAIL_REQUIRED'
      );
    }

    const options = await withUserDatabaseContext(user, async ({ sql, transaction }) => {
      const existing = await new sql.Request(transaction).query(`
        SELECT CredentialId AS id, Transports AS transports
        FROM dbo.UserPasskeys;
      `);
      if ((existing.recordset || []).length >= MAX_PASSKEYS_PER_USER) {
        throw new PasskeyRequestError('Legfeljebb 10 passkey regisztrálható egy fiókhoz.', 409, 'PASSKEY_LIMIT_REACHED');
      }

      const generated = await generateRegistrationOptions({
        rpName: config.rpName,
        rpID: config.rpID,
        userName: displayEmail,
        userDisplayName: displayEmail,
        userID: Buffer.from(user.userId.replace(/-/g, ''), 'hex'),
        attestationType: 'none',
        timeout: 60000,
        excludeCredentials: (existing.recordset || []).map((item) => ({
          id: item.id,
          transports: item.transports ? JSON.parse(item.transports) : undefined
        })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' }
      });

      await new sql.Request(transaction)
        .input('tenantId', sql.UniqueIdentifier, user.tenantId)
        .input('ownerUserId', sql.UniqueIdentifier, user.userId)
        .input('challenge', sql.VarChar(128), generated.challenge)
        .query(`
          DELETE FROM dbo.UserPasskeyChallenges
          WHERE TenantId = @tenantId AND OwnerUserId = @ownerUserId
            AND Purpose = N'registration';

          INSERT INTO dbo.UserPasskeyChallenges
            (TenantId, OwnerUserId, Purpose, Challenge, ExpiresAt)
          VALUES
            (@tenantId, @ownerUserId, N'registration', @challenge,
             DATEADD(MINUTE, ${CHALLENGE_TTL_MINUTES}, SYSUTCDATETIME()));
        `);
      return generated;
    });

    return response(200, options);
  })
});

app.http('verifyPasskeyRegistration', {
  methods: ['POST'], authLevel: 'anonymous', route: 'passkeys/register/verify',
  handler: async (request, context) => run(request, context, async (user) => {
    const config = getWebAuthnConfig();
    const body = await parseJson(request);
    const credentialResponse = body.response;
    const displayName = normalizeDisplayName(body.displayName);
    if (!displayName) {
      throw new PasskeyRequestError('Adj nevet az eszköznek, hogy később egyértelműen felismerd és törölhesd.');
    }
    if (!credentialResponse || typeof credentialResponse !== 'object' || Array.isArray(credentialResponse)) {
      throw new PasskeyRequestError('Hiányzik a hitelesítő eszköz válasza.');
    }

    // Consume the challenge in a committed transaction before verification:
    // even an invalid response cannot replay a previously issued challenge.
    const challengeResult = await withUserDatabaseContext(user, ({ sql, transaction }) =>
      new sql.Request(transaction)
        .input('tenantId', sql.UniqueIdentifier, user.tenantId)
        .input('ownerUserId', sql.UniqueIdentifier, user.userId)
        .query(`
          DELETE FROM dbo.UserPasskeyChallenges
          OUTPUT DELETED.Challenge AS challenge
          WHERE TenantId = @tenantId AND OwnerUserId = @ownerUserId
            AND Purpose = N'registration'
            AND ExpiresAt > SYSUTCDATETIME();
        `)
    );
    const expectedChallenge = challengeResult.recordset?.[0]?.challenge;
    if (!expectedChallenge) {
      throw new PasskeyRequestError('A regisztrációs kérés lejárt. Indítsd újra a passkey regisztrációt.', 400, 'PASSKEY_CHALLENGE_EXPIRED');
    }

    let verification;
    try {
      const { verifyRegistrationResponse } = await getWebAuthn();
      verification = await verifyRegistrationResponse({
        response: credentialResponse,
        expectedChallenge,
        expectedOrigin: config.origin,
        expectedRPID: config.rpID,
        requireUserVerification: true
      });
    } catch {
      throw new PasskeyRequestError('A passkey ellenőrzése nem sikerült. Indítsd újra a regisztrációt.', 400, 'PASSKEY_VERIFICATION_FAILED');
    }
    if (!verification.verified || !verification.registrationInfo) {
      throw new PasskeyRequestError('A passkey ellenőrzése nem sikerült.', 400, 'PASSKEY_VERIFICATION_FAILED');
    }

    const info = verification.registrationInfo;
    const credential = info.credential;
    if (
      !credential || typeof credential.id !== 'string' || !credential.id || credential.id.length > 1024 ||
      !(credential.publicKey instanceof Uint8Array) ||
      !Number.isSafeInteger(credential.counter) || credential.counter < 0 ||
      !['singleDevice', 'multiDevice'].includes(info.credentialDeviceType)
    ) {
      throw new PasskeyRequestError('A hitelesítő eszköz adatai érvénytelenek.', 400, 'PASSKEY_CREDENTIAL_INVALID');
    }

    const transports = Array.isArray(credential.transports) ? JSON.stringify(credential.transports) : null;
    const aaguid = typeof info.aaguid === 'string' && GUID_RE.test(info.aaguid) ? info.aaguid : null;

    await withUserDatabaseContext(user, async ({ sql, transaction }) => {
      const count = await new sql.Request(transaction).query(
        'SELECT COUNT_BIG(1) AS passkeyCount FROM dbo.UserPasskeys WITH (UPDLOCK, HOLDLOCK);'
      );
      if (Number(count.recordset?.[0]?.passkeyCount || 0) >= MAX_PASSKEYS_PER_USER) {
        throw new PasskeyRequestError('Legfeljebb 10 passkey regisztrálható egy fiókhoz.', 409, 'PASSKEY_LIMIT_REACHED');
      }

      await new sql.Request(transaction)
        .input('tenantId', sql.UniqueIdentifier, user.tenantId)
        .input('ownerUserId', sql.UniqueIdentifier, user.userId)
        .input('credentialId', sql.VarChar(1024), credential.id)
        .input('publicKey', sql.VarBinary(sql.MAX), Buffer.from(credential.publicKey))
        .input('signCount', sql.BigInt, credential.counter)
        .input('transports', sql.NVarChar(500), transports)
        .input('deviceType', sql.NVarChar(20), info.credentialDeviceType)
        .input('backedUp', sql.Bit, info.credentialBackedUp === true)
        .input('aaguid', sql.UniqueIdentifier, aaguid)
        .input('displayName', sql.NVarChar(100), displayName)
        .query(`
          INSERT INTO dbo.UserPasskeys
            (TenantId, OwnerUserId, CredentialId, PublicKey, SignCount,
             Transports, DeviceType, BackedUp, Aaguid, DisplayName)
          VALUES
            (@tenantId, @ownerUserId, @credentialId, @publicKey, @signCount,
             @transports, @deviceType, @backedUp, @aaguid, @displayName);
        `);
    });

    return response(201, { registered: true });
  })
});

app.http('deletePasskey', {
  methods: ['DELETE'], authLevel: 'anonymous', route: 'passkeys/{id}',
  handler: async (request, context) => run(request, context, async (user) => {
    const id = request.params.id;
    if (typeof id !== 'string' || !GUID_RE.test(id)) {
      throw new PasskeyRequestError('Érvénytelen passkey-azonosító.');
    }
    const result = await withUserDatabaseContext(user, ({ sql, transaction }) =>
      new sql.Request(transaction)
        .input('passkeyId', sql.UniqueIdentifier, id)
        .query(`
          DELETE FROM dbo.UserPasskeys
          OUTPUT DELETED.PasskeyId AS id
          WHERE PasskeyId = @passkeyId;
        `)
    );
    if (!result.recordset?.length) {
      return response(404, { error: 'passkey_not_found', message: 'A passkey nem található.' });
    }
    return response(200, { deleted: true });
  })
});
