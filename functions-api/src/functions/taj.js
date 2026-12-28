'use strict';

const { app } = require('@azure/functions');
const crypto = require('node:crypto');
const {
  authenticateRequest,
  UnauthorizedError,
  AuthConfigurationError
} = require('../lib/auth');
const {
  withUserDatabaseContext,
  DatabaseConfigurationError
} = require('../lib/database');

const MAX_CHANGES = 2;

class TajValidationError extends Error {
  constructor(message) {
    super(message);
    this.code = 'TAJ_VALIDATION_ERROR';
  }
}

function response(status, body) {
  return { status, headers: { 'Cache-Control': 'private, no-store' }, jsonBody: body };
}

function getEncryptionKey() {
  const encoded = (process.env.TAJ_ENCRYPTION_KEY || '').trim();
  if (!encoded) {
    const error = new Error('TAJ_ENCRYPTION_KEY is not configured.');
    error.code = 'TAJ_ENCRYPTION_NOT_CONFIGURED';
    throw error;
  }
  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32) {
    const error = new Error('TAJ_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
    error.code = 'TAJ_ENCRYPTION_NOT_CONFIGURED';
    throw error;
  }
  return key;
}

function encryptTaj(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return {
    encrypted: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64')
  };
}

function decryptTaj(row) {
  if (!row?.tajEncrypted) return null;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(),
    Buffer.from(row.tajIv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(row.tajAuthTag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(row.tajEncrypted, 'base64')),
    decipher.final()
  ]).toString('utf8');
}

function validateTaj(value) {
  if (typeof value !== 'string') throw new TajValidationError('A TAJ-szám megadása kötelező.');
  const digits = value.replace(/[\s-]/g, '');
  if (!/^\d{9}$/.test(digits)) throw new TajValidationError('A TAJ-szám pontosan 9 számjegyből álljon.');
  const sum = digits.slice(0, 8).split('').reduce((total, digit, index) =>
    total + Number(digit) * (index % 2 === 0 ? 3 : 7), 0);
  if (sum % 10 !== Number(digits[8])) throw new TajValidationError('A megadott TAJ-szám ellenőrző száma érvénytelen.');
  return digits;
}

function maskTaj(value) {
  return value ? `***-***-${value.slice(-3)}` : null;
}

function handleCommonError(error, context, operation) {
  if (error instanceof UnauthorizedError || error?.code === 'UNAUTHORIZED') {
    return response(401, { error: 'unauthorized', message: 'Érvényes bejelentkezés szükséges.' });
  }
  if (error instanceof AuthConfigurationError || error?.code === 'AUTH_CONFIGURATION_ERROR') {
    context.error('Leletke TAJ authentication configuration error.');
    return response(503, { error: 'authentication_not_configured', message: 'A biztonságos API-hitelesítés beállítása még nem teljes.' });
  }
  if (error instanceof DatabaseConfigurationError || error?.code === 'DATABASE_CONFIGURATION_ERROR') {
    context.error('Leletke TAJ database configuration error.');
    return response(503, { error: 'database_not_configured', message: 'Az adatbázis-kapcsolat beállítása még nem teljes.' });
  }
  if (error?.code === 'TAJ_ENCRYPTION_NOT_CONFIGURED') {
    context.error('Leletke TAJ encryption is not configured.');
    return response(503, { error: 'taj_encryption_not_configured', message: 'A TAJ-adatok titkosítása még nincs beállítva.' });
  }
  context.error(`Leletke TAJ ${operation} failed:`, error?.code || error?.name || 'UNKNOWN');
  return response(503, { error: 'taj_unavailable', message: 'A TAJ-adat jelenleg nem érhető el. Próbáld újra később.' });
}

app.http('getTaj', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'profile/taj',
  handler: async (request, context) => {
    try {
      const user = await authenticateRequest(request);
      const result = await withUserDatabaseContext(user, async ({ sql, transaction }) =>
        new sql.Request(transaction)
          .input('tenantId', sql.UniqueIdentifier, user.tenantId)
          .input('ownerUserId', sql.UniqueIdentifier, user.userId)
          .query(`
            SELECT TajEncrypted AS tajEncrypted, TajIv AS tajIv,
              TajAuthTag AS tajAuthTag, TajChangeCount AS tajChangeCount
            FROM dbo.UserProfiles
            WHERE TenantId = @tenantId AND OwnerUserId = @ownerUserId;
          `)
      );
      const row = result.recordset?.[0] || null;
      const value = decryptTaj(row);
      return response(200, {
        tajMasked: maskTaj(value),
        tajChangeCount: row?.tajChangeCount || 0,
        tajCanChange: (row?.tajChangeCount || 0) < MAX_CHANGES
      });
    } catch (error) {
      return handleCommonError(error, context, 'read');
    }
  }
});

app.http('saveTaj', {
  methods: ['PUT'],
  authLevel: 'anonymous',
  route: 'profile/taj',
  handler: async (request, context) => {
    try {
      const user = await authenticateRequest(request);
      let body;
      try { body = await request.json(); } catch { throw new TajValidationError('Érvényes JSON-kérés szükséges.'); }
      const tajNumber = validateTaj(body?.tajNumber);
      const encrypted = encryptTaj(tajNumber);

      const result = await withUserDatabaseContext(user, async ({ sql, transaction }) => {
        const existing = await new sql.Request(transaction)
          .input('tenantId', sql.UniqueIdentifier, user.tenantId)
          .input('ownerUserId', sql.UniqueIdentifier, user.userId)
          .query(`
            SELECT TajEncrypted AS tajEncrypted, TajIv AS tajIv,
              TajAuthTag AS tajAuthTag, TajChangeCount AS tajChangeCount
            FROM dbo.UserProfiles WITH (UPDLOCK, HOLDLOCK)
            WHERE TenantId = @tenantId AND OwnerUserId = @ownerUserId;
          `);
        const row = existing.recordset?.[0] || null;
        const currentValue = decryptTaj(row);
        if (currentValue === tajNumber) {
          return { saved: true, unchanged: true, tajMasked: maskTaj(currentValue), tajChangeCount: row.tajChangeCount };
        }
        if ((row?.tajChangeCount || 0) >= MAX_CHANGES) {
          return { saved: false, limitReached: true };
        }

        const query = new sql.Request(transaction)
          .input('tenantId', sql.UniqueIdentifier, user.tenantId)
          .input('ownerUserId', sql.UniqueIdentifier, user.userId)
          .input('tajEncrypted', sql.NVarChar(128), encrypted.encrypted)
          .input('tajIv', sql.NVarChar(32), encrypted.iv)
          .input('tajAuthTag', sql.NVarChar(32), encrypted.authTag);

        if (row) {
          await query.query(`
            UPDATE dbo.UserProfiles
            SET TajEncrypted = @tajEncrypted, TajIv = @tajIv,
              TajAuthTag = @tajAuthTag, TajChangeCount = TajChangeCount + 1,
              UpdatedAt = SYSUTCDATETIME()
            WHERE TenantId = @tenantId AND OwnerUserId = @ownerUserId;
          `);
          return { saved: true, tajChangeCount: row.tajChangeCount + 1 };
        }

        await query.query(`
          INSERT INTO dbo.UserProfiles
            (TenantId, OwnerUserId, TajEncrypted, TajIv, TajAuthTag, TajChangeCount)
          VALUES
            (@tenantId, @ownerUserId, @tajEncrypted, @tajIv, @tajAuthTag, 1);
        `);
        return { saved: true, tajChangeCount: 1 };
      });

      if (result.limitReached) {
        return response(409, { error: 'taj_change_limit_reached', message: 'A TAJ-számot már kétszer mentetted, ezért több módosításra nincs lehetőség.' });
      }
      return response(200, {
        saved: true,
        unchanged: result.unchanged === true,
        tajMasked: result.tajMasked || maskTaj(tajNumber),
        tajChangeCount: result.tajChangeCount,
        tajCanChange: result.tajChangeCount < MAX_CHANGES
      });
    } catch (error) {
      if (error instanceof TajValidationError || error?.code === 'TAJ_VALIDATION_ERROR') {
        return response(400, { error: 'invalid_taj', message: error.message });
      }
      return handleCommonError(error, context, 'save');
    }
  }
});
