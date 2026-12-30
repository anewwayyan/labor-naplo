# LaborNapló Azure SQL database setup

These scripts target the Azure SQL database `labor-naplo-db` on
`labor-naplo-sql.database.windows.net`.

## Deployment order

1. Deploy the Functions API from `feature/azure-functions-api` and confirm the
   GitHub Actions deployment succeeds.
2. In the Function App `labor-naplo-api`, add these application settings:
   - `AZURE_SQL_SERVER=labor-naplo-sql.database.windows.net`
   - `AZURE_SQL_DATABASE=labor-naplo-db`
   - Do not set `AZURE_SQL_CLIENT_ID` when using the Function App's
     system-assigned managed identity. It is optional only for a user-assigned
     identity.
3. Connect to `labor-naplo-db` as the Microsoft Entra administrator and run
   `001_create_schema.sql`.
4. Confirm the schema exists, then run `002_enable_row_level_security.sql`.
   This second migration creates the application role, grants the minimum
   table permissions and enables the RLS policy.
5. Call the authenticated endpoint
   `GET /api/db-check` with a valid LaborNapló API access token. A successful
   response confirms that the Function App connected using managed identity,
   set its read-only session context and queried only the reports visible to
   that user under RLS.
6. Run `003_create_user_profiles.sql` after the existing schema and RLS
   migrations. It creates the per-user profile root and the health-background
   collections (`HealthConditions`, `MedicalEvents`, `Medications`,
   `Allergies`) with a dedicated RLS policy. This migration is manual; review
   it before execution and do not put real health data into test records.
7. Run `005_create_lab_parameter_favorites.sql` after
   `002_enable_row_level_security.sql` and `003_create_user_profiles.sql`.
   It creates the per-user favorites table, grants only the required favorites
   operations, and adds the tenant-owner predicate to the existing
   `LabOwnerIsolation` policy. This migration is manual and does not modify
   existing lab results.
8. Run `006_add_encrypted_taj.sql` after
   `003_create_user_profiles.sql`, if it has not already been applied. It adds
   the encrypted TAJ columns to user profiles.
9. Run `007_create_user_passkeys.sql` after
   `002_enable_row_level_security.sql`. It creates the passkey credential
   table and adds it to the existing `LabOwnerIsolation` policy. It does not
   modify existing users, profiles, or laboratory records. This migration is
   manual and must be reviewed before execution.
10. Run `008_create_user_passkey_challenges.sql` only after
    `007_create_user_passkeys.sql`. This adds the short-lived, owner-isolated
    challenge table used during passkey registration. Review and run it
    manually; it does not change existing accounts or OTP sign-in.
11. Run `009_create_user_passkey_authentication_challenges.sql` after
    `007_create_user_passkeys.sql` and `008_create_user_passkey_challenges.sql`.
    It creates the short-lived challenge store used before a user is
    authenticated and a narrowly scoped procedure to resolve a passkey
    credential ID to its public credential data and owner. The authentication
    challenge table intentionally has no owner RLS because the user identity
    is not known at challenge creation time. The procedure runs as owner to
    cross the passkey table's RLS boundary for this exact lookup only. Review
    and run this migration manually; it does not create sessions or enable
    passkey sign-in by itself.
12. Run `010_create_app_sessions.sql` after migration 009. It creates opaque,
    revocable seven-day application sessions and a database-backed IP hash
    rate limiter for unauthenticated passkey attempts. The API role receives
    EXECUTE on narrowly scoped owner-executed procedures only; it receives no
    direct access to the session or rate-limit tables. Review and run this
    migration manually before testing passkey sign-in.

For the Functions API, configure `WEBAUTHN_RP_ID=leletke.hu`,
`WEBAUTHN_RP_NAME=Leletke`, and
`WEBAUTHN_ORIGIN=https://leletke.hu` in the Function App settings before
enabling the registration UI. The origin must exactly match the browser origin. The standalone API should be
served through `https://api.leletke.hu`; the passkey session cookie is host-only
for that API host and is sent by the SPA using credentialed CORS requests.

## Security notes

- The API derives `TenantId` and `OwnerUserId` from the verified token's
  `tid` and `oid` claims. It does not accept either value from request data.
- The API uses a one-connection pool per database operation and physically
  closes it after the transaction. This is deliberately conservative for
  the first version because the session-context keys are set read-only.
- The application role cannot hard-delete records. It cannot update ownership
  columns. `LabValueHistory` is append-only for the application role.
- RLS is defense in depth, not a replacement for token validation,
  parameterized SQL and least-privilege permissions.
- The current SQL Server network setting that allows Azure services to reach
  the server is a temporary development convenience. Revisit it before
  production; prefer private networking or a narrowly scoped network design.
- The database migration scripts are not automatically executed by GitHub
  Actions. Run them manually as the database administrator in the documented
  order. Do not run the RLS migration before the initial schema exists.

## Laboratory parameter catalog

The source catalog is maintained in `database/catalog/lab-parameters-v1.json`.
It currently contains an initial reviewed tranche; see
`database/catalog/README.md` for normalization, alias and specimen-separation
rules. Validate it with:

```bash
node database/catalog/validate-catalog.js
```

The catalog SQL scripts are version-controlled. They are not run automatically
by GitHub Actions. Review the scripts and execute them manually as the Azure SQL
database administrator in the order listed above. Do not execute them against
production until the corresponding pull request has been reviewed and merged.
