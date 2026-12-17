'use strict';

const { app } = require('@azure/functions');
const {
  authenticateRequest,
  UnauthorizedError,
  AuthConfigurationError
} = require('../lib/auth');
const {
  withUserDatabaseContext,
  DatabaseConfigurationError
} = require('../lib/database');

function response(status, error, message) {
  return {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
    jsonBody: error ? { error, message } : message
  };
}

function profileFromRow(row) {
  if (!row) {
    return {
      firstName: null,
      preferredName: null,
      greetingEnabled: true,
      dateOfBirth: null,
      sex: null
    };
  }
  return {
    firstName: row.firstName,
    preferredName: row.preferredName,
    greetingEnabled: row.greetingEnabled,
    dateOfBirth: row.dateOfBirth ? new Date(row.dateOfBirth).toISOString().slice(0, 10) : null,
    sex: row.sex
  };
}

app.http('getBootstrap', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'bootstrap',
  handler: async (request, context) => {
    try {
      // Authenticate once, then read the profile and approved values inside
      // the same operation-scoped SQL connection and verified RLS context.
      const user = await authenticateRequest(request);
      const result = await withUserDatabaseContext(user, async ({ sql, transaction }) => {
        const profileResult = await new sql.Request(transaction)
          .input('tenantId', sql.UniqueIdentifier, user.tenantId)
          .input('ownerUserId', sql.UniqueIdentifier, user.userId)
          .query(`
            SELECT FirstName AS firstName, PreferredName AS preferredName,
              GreetingEnabled AS greetingEnabled, DateOfBirth AS dateOfBirth, Sex AS sex
            FROM dbo.UserProfiles
            WHERE TenantId = @tenantId AND OwnerUserId = @ownerUserId;
          `);

        const valuesResult = await new sql.Request(transaction)
          .input('tenantId', sql.UniqueIdentifier, user.tenantId)
          .input('ownerUserId', sql.UniqueIdentifier, user.userId)
          .query(`
            SELECT v.LabValueId AS labValueId, v.ReportId AS reportId,
              v.OriginalParameterName AS parameterName, v.ValueNumeric AS valueNumeric,
              v.ValueText AS valueText, v.Unit AS unit, v.ReferenceRange AS referenceRange,
              v.ReferenceLow AS referenceLow, v.ReferenceHigh AS referenceHigh,
              v.IsAbnormal AS isAbnormal, r.SampleDate AS sampleDate,
              r.LabName AS labName, r.OriginalFileName AS originalFileName
            FROM dbo.LabValues v
            INNER JOIN dbo.LabReports r
              ON r.ReportId = v.ReportId AND r.TenantId = v.TenantId AND r.OwnerUserId = v.OwnerUserId
            WHERE v.TenantId = @tenantId AND v.OwnerUserId = @ownerUserId
              AND v.IsDeleted = 0 AND r.Status = N'Approved'
            ORDER BY r.SampleDate DESC, r.CreatedAt DESC, v.OriginalParameterName;
          `);

        return {
          profileRow: profileResult.recordset?.[0] || null,
          labValues: valuesResult.recordset || []
        };
      });

      return response(200, null, {
        profile: profileFromRow(result.profileRow),
        profileExists: Boolean(result.profileRow),
        labValues: result.labValues
      });
    } catch (error) {
      if (error instanceof UnauthorizedError || error?.code === 'UNAUTHORIZED') {
        return {
          status: 401,
          headers: { 'Cache-Control': 'private, no-store', 'WWW-Authenticate': 'Bearer' },
          jsonBody: { error: 'unauthorized', message: 'Érvényes bejelentkezés szükséges.' }
        };
      }
      if (error instanceof AuthConfigurationError || error?.code === 'AUTH_CONFIGURATION_ERROR') {
        context.error('Leletke bootstrap authentication configuration error.');
        return response(503, 'authentication_not_configured', 'A biztonságos API-hitelesítés beállítása még nem teljes.');
      }
      if (error instanceof DatabaseConfigurationError || error?.code === 'DATABASE_CONFIGURATION_ERROR') {
        context.error('Leletke bootstrap database configuration error.');
        return response(503, 'database_not_configured', 'Az adatbázis-kapcsolat beállítása még nem teljes.');
      }
      context.error('Leletke bootstrap query failed:', error?.code || error?.name || 'UNKNOWN');
      return response(503, 'bootstrap_unavailable', 'A kezdőoldal adatai jelenleg nem érhetők el. Próbáld újra később.');
    }
  }
});
