'use strict';

const { app } = require('@azure/functions');
const { withSystemDatabaseContext, withUserDatabaseContext, DatabaseConfigurationError } = require('../lib/database');
const { getWebAuthnConfig } = require('../lib/passkey-config');
const {
  SESSION_TTL_SECONDS,
  buildSessionCookie,
  createAppSession,
  hasTrustedOrigin,
  recordPasskeyAuthenticationAttempt,
  getCookie,
  revokeAppSession
} = require('../lib/sessions');

const CHALLENGE_TTL_MINUTES = 5;
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class PasskeyAuthenticationError extends Error {
  constructor(message, status = 400, code = 'INVALID_PASSKEY_REQUEST') {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function response(status, body, headers = {}) {
  return {
    status,
    headers: { 'Cache-Control': 'private, no-store', ...headers },
    jsonBody: body
  };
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
    throw new PasskeyAuthenticationError('Érvényes JSON-kérés szükséges.');
  }
}

function parseTransports(value) {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function commonError(error, context, operation) {
  if (error instanceof PasskeyAuthenticationError) {
    return response(error.status || 400, { error: error.code, message: error.message });
  }
  if (error instanceof DatabaseConfigurationError || error?.code === 'DATABASE_CONFIGURATION_ERROR') {
    context.error('Leletke passkey authentication database configuration error.');
    return response(503, { error: 'database_not_configured', message: 'Az adatbázis-kapcsolat beállítása még nem teljes.' });
  }
  if (error?.code === 'WEBAUTHN_NOT_CONFIGURED') {
    context.error('Leletke WebAuthn configuration is incomplete.');
    return response(503, { error: 'passkeys_not_configured', message: 'A passkey funkció beállítása még nem teljes.' });
  }
  context.error('Leletke passkey authentication ' + operation + ' failed:', error?.code || error?.name || 'UNKNOWN');
  return response(503, { error: 'passkey_unavailable', message: 'A passkey-belépés jelenleg nem érhető el. Próbáld újra később.' });
}

async function enforceRequestOrigin(request) {
  if (!hasTrustedOrigin(request)) {
    throw new PasskeyAuthenticationError('A kérés eredete nem engedélyezett.', 403, 'ORIGIN_NOT_ALLOWED');
  }
}

async function enforceRateLimit(request) {
  const allowed = await recordPasskeyAuthenticationAttempt(request);
  if (!allowed) {
    throw new PasskeyAuthenticationError(
      'Túl sok passkey-belépési kísérlet történt. Várj 15 percet, majd próbáld újra.',
      429,
      'PASSKEY_RATE_LIMITED'
    );
  }
}

app.http('passkeyAuthenticationOptions', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'passkeys/authenticate/options',
  handler: async (request, context) => {
    try {
      await enforceRequestOrigin(request);
      await enforceRateLimit(request);

      const config = getWebAuthnConfig();
      const { generateAuthenticationOptions } = await getWebAuthn();
      const options = await generateAuthenticationOptions({
        rpID: config.rpID,
        timeout: 60000,
        userVerification: 'required',
        // Empty allowCredentials enables discoverable/resident passkeys.
        allowCredentials: []
      });

      const challengeResult = await withSystemDatabaseContext(({ sql, pool }) =>
        new sql.Request(pool)
          .input('challenge', sql.VarChar(128), options.challenge)
          .query(
            "DELETE FROM dbo.UserPasskeyAuthenticationChallenges WHERE ExpiresAt <= SYSUTCDATETIME();\n" +
            "INSERT INTO dbo.UserPasskeyAuthenticationChallenges (Challenge, ExpiresAt)\n" +
            "OUTPUT INSERTED.ChallengeId AS challengeId\n" +
            "VALUES (@challenge, DATEADD(MINUTE, 5, SYSUTCDATETIME()));"
          )
      );

      const challengeId = challengeResult.recordset?.[0]?.challengeId;
      if (!challengeId) throw new Error('Authentication challenge was not persisted.');

      return response(200, { challengeId, options });
    } catch (error) {
      return commonError(error, context, 'options');
    }
  }
});

app.http('verifyPasskeyAuthentication', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'passkeys/authenticate/verify',
  handler: async (request, context) => {
    try {
      await enforceRequestOrigin(request);
      await enforceRateLimit(request);

      const body = await parseJson(request);
      const challengeId = body.challengeId;
      const credentialResponse = body.response;

      if (typeof challengeId !== 'string' || !GUID_RE.test(challengeId)) {
        throw new PasskeyAuthenticationError('Érvénytelen vagy hiányzó belépési azonosító.');
      }
      if (
        !credentialResponse ||
        typeof credentialResponse !== 'object' ||
        Array.isArray(credentialResponse) ||
        typeof credentialResponse.id !== 'string' ||
        !credentialResponse.id ||
        credentialResponse.id.length > 1024
      ) {
        throw new PasskeyAuthenticationError('A passkey-válasz hiányzik vagy érvénytelen.');
      }

      // Consume the challenge before verification so it cannot be replayed.
      const challengeResult = await withSystemDatabaseContext(({ sql, pool }) =>
        new sql.Request(pool)
          .input('challengeId', sql.UniqueIdentifier, challengeId)
          .query(
            "DELETE FROM dbo.UserPasskeyAuthenticationChallenges\n" +
            "OUTPUT DELETED.Challenge AS challenge\n" +
            "WHERE ChallengeId = @challengeId\n" +
            "AND ExpiresAt > SYSUTCDATETIME();"
          )
      );
      const expectedChallenge = challengeResult.recordset?.[0]?.challenge;
      if (!expectedChallenge) {
        throw new PasskeyAuthenticationError(
          'A belépési kérés lejárt vagy már felhasználtad. Indítsd újra a passkey-belépést.',
          400,
          'PASSKEY_CHALLENGE_EXPIRED'
        );
      }

      const credentialResult = await withSystemDatabaseContext(({ sql, pool }) =>
        new sql.Request(pool)
          .input('credentialId', sql.VarChar(1024), credentialResponse.id)
          .execute('Security.GetPasskeyForAuthentication')
      );
      const stored = credentialResult.recordset?.[0];
      if (!stored) {
        throw new PasskeyAuthenticationError('Nem található ehhez a passkey-hez tartozó fiók.', 401, 'PASSKEY_NOT_FOUND');
      }

      const previousCounter = Number(stored.SignCount);
      if (!Number.isSafeInteger(previousCounter) || previousCounter < 0) {
        throw new PasskeyAuthenticationError('A passkey számlálóadata érvénytelen.', 401, 'PASSKEY_CREDENTIAL_INVALID');
      }

      const config = getWebAuthnConfig();
      let verification;
      try {
        const { verifyAuthenticationResponse } = await getWebAuthn();
        verification = await verifyAuthenticationResponse({
          response: credentialResponse,
          expectedChallenge,
          expectedOrigin: config.origin,
          expectedRPID: config.rpID,
          credential: {
            id: stored.CredentialId,
            publicKey: new Uint8Array(stored.PublicKey),
            counter: previousCounter,
            transports: parseTransports(stored.Transports)
          },
          requireUserVerification: true
        });
      } catch {
        throw new PasskeyAuthenticationError('A passkey ellenőrzése nem sikerült. Próbáld újra.', 401, 'PASSKEY_VERIFICATION_FAILED');
      }

      if (!verification?.verified || !verification.authenticationInfo) {
        throw new PasskeyAuthenticationError('A passkey ellenőrzése nem sikerült.', 401, 'PASSKEY_VERIFICATION_FAILED');
      }

      const nextCounter = Number(verification.authenticationInfo.newCounter);
      if (!Number.isSafeInteger(nextCounter) || nextCounter < 0) {
        throw new PasskeyAuthenticationError('A passkey válasza érvénytelen számlálóadatot tartalmaz.', 401, 'PASSKEY_COUNTER_INVALID');
      }

      const user = {
        tenantId: String(stored.TenantId || '').toLowerCase(),
        userId: String(stored.OwnerUserId || '').toLowerCase()
      };
      if (!GUID_RE.test(user.tenantId) || !GUID_RE.test(user.userId)) {
        throw new PasskeyAuthenticationError('A passkey fiókadatai érvénytelenek.', 401, 'PASSKEY_OWNER_INVALID');
      }

      // Compare-and-update prevents concurrent assertions from overwriting a
      // newer signature counter. The user context preserves the existing RLS.
      const updateResult = await withUserDatabaseContext(user, ({ sql, transaction }) =>
        new sql.Request(transaction)
          .input('passkeyId', sql.UniqueIdentifier, stored.PasskeyId)
          .input('previousCounter', sql.BigInt, previousCounter)
          .input('nextCounter', sql.BigInt, nextCounter)
          .query(
            "UPDATE dbo.UserPasskeys\n" +
            "SET SignCount = @nextCounter, LastUsedAt = SYSUTCDATETIME()\n" +
            "WHERE PasskeyId = @passkeyId AND SignCount = @previousCounter;"
          )
      );
      if (updateResult.rowsAffected?.[0] !== 1) {
        throw new PasskeyAuthenticationError('A passkey állapota közben megváltozott. Indítsd újra a belépést.', 409, 'PASSKEY_STATE_CHANGED');
      }

      const session = await createAppSession(user);
      return response(200, {
        authenticated: true,
        method: 'passkey',
        expiresIn: SESSION_TTL_SECONDS
      }, {
        'Set-Cookie': buildSessionCookie(session.token)
      });
    } catch (error) {
      return commonError(error, context, 'verification');
    }
  }
});

app.http('logoutAppSession', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'auth/logout',
  handler: async (request, context) => {
    try {
      await enforceRequestOrigin(request);
      const token = getCookie(request);
      if (token) await revokeAppSession(token);
      return {
        status: 200,
        headers: {
          'Cache-Control': 'no-store',
          'Set-Cookie': buildSessionCookie('', 0)
        },
        jsonBody: { signedOut: true }
      };
    } catch (error) {
      return commonError(error, context, 'logout');
    }
  }
});
