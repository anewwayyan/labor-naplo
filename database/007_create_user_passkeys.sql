/*
Leletke - WebAuthn passkey credential storage
Migration: 007_create_user_passkeys.sql
Target: labor-naplo-db

Prerequisites:
- Run 001_create_schema.sql and 002_enable_row_level_security.sql.
- Security.fn_LabOwnerPredicate and the enabled Security.LabOwnerIsolation
  policy must exist.
- The API must derive TenantId and OwnerUserId only from verified Entra
  External ID token claims (tid and oid). Never accept ownership from the client.

This migration stores public WebAuthn credential material only. Private keys
remain on the user's authenticator/device and are never uploaded.
It does not change existing users, profiles, lab records, or OTP sign-in.
Challenges and sessions are deliberately handled outside this migration.
*/

SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF DATABASE_PRINCIPAL_ID(N'labornaplo_app_role') IS NULL
    THROW 51001, 'Run database/002_enable_row_level_security.sql before this migration.', 1;

IF NOT EXISTS
(
    SELECT 1
    FROM sys.security_policies
    WHERE name = N'LabOwnerIsolation'
      AND schema_id = SCHEMA_ID(N'Security')
      AND is_enabled = 1
)
    THROW 51002, 'The enabled Security.LabOwnerIsolation policy is required.', 1;

IF OBJECT_ID(N'dbo.UserPasskeys', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.UserPasskeys
    (
        PasskeyId       uniqueidentifier NOT NULL
            CONSTRAINT DF_UserPasskeys_Id DEFAULT (NEWSEQUENTIALID()),
        TenantId        uniqueidentifier NOT NULL,
        OwnerUserId     uniqueidentifier NOT NULL,

        /* Base64url credential ID; binary collation preserves case. */
        CredentialId    varchar(1024) COLLATE Latin1_General_100_BIN2 NOT NULL,
        PublicKey       varbinary(max) NOT NULL,
        SignCount       bigint NOT NULL
            CONSTRAINT DF_UserPasskeys_SignCount DEFAULT (0),

        Transports      nvarchar(500) NULL,
        DeviceType      nvarchar(20) NOT NULL,
        BackedUp        bit NOT NULL
            CONSTRAINT DF_UserPasskeys_BackedUp DEFAULT (0),
        Aaguid          uniqueidentifier NULL,
        DisplayName     nvarchar(100) NULL,

        CreatedAt       datetime2(3) NOT NULL
            CONSTRAINT DF_UserPasskeys_CreatedAt DEFAULT (SYSUTCDATETIME()),
        LastUsedAt      datetime2(3) NULL,
        RowVersion      rowversion NOT NULL,

        CONSTRAINT PK_UserPasskeys PRIMARY KEY (PasskeyId),
        CONSTRAINT UQ_UserPasskeys_CredentialId UNIQUE (CredentialId),
        CONSTRAINT CK_UserPasskeys_SignCount CHECK (SignCount >= 0),
        CONSTRAINT CK_UserPasskeys_DeviceType
            CHECK (DeviceType IN (N'singleDevice', N'multiDevice')),
        CONSTRAINT CK_UserPasskeys_Transports
            CHECK (Transports IS NULL OR ISJSON(Transports) = 1)
    );

    CREATE INDEX IX_UserPasskeys_Owner_CreatedAt
        ON dbo.UserPasskeys (TenantId, OwnerUserId, CreatedAt DESC);
END;

/*
The API can create and remove credentials. Updates are limited to mutable
authenticator metadata; credential ID, public key and ownership are immutable.
*/
GRANT SELECT, INSERT, DELETE
    ON OBJECT::dbo.UserPasskeys TO [labornaplo_app_role];

GRANT UPDATE (SignCount, Transports, DeviceType, BackedUp, DisplayName, LastUsedAt)
    ON OBJECT::dbo.UserPasskeys TO [labornaplo_app_role];

DENY UPDATE (TenantId, OwnerUserId)
    ON OBJECT::dbo.UserPasskeys TO [labornaplo_app_role];

/* Add the passkey table to the existing tenant + owner RLS policy. */
IF NOT EXISTS
(
    SELECT 1
    FROM sys.security_predicates sp
    INNER JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.name = N'LabOwnerIsolation'
      AND p.schema_id = SCHEMA_ID(N'Security')
      AND sp.target_object_id = OBJECT_ID(N'dbo.UserPasskeys')
)
BEGIN
    ALTER SECURITY POLICY [Security].[LabOwnerIsolation]
        ADD FILTER PREDICATE [Security].[fn_LabOwnerPredicate]([TenantId], [OwnerUserId])
            ON [dbo].[UserPasskeys],
        ADD BLOCK PREDICATE [Security].[fn_LabOwnerPredicate]([TenantId], [OwnerUserId])
            ON [dbo].[UserPasskeys] AFTER INSERT,
        ADD BLOCK PREDICATE [Security].[fn_LabOwnerPredicate]([TenantId], [OwnerUserId])
            ON [dbo].[UserPasskeys] BEFORE UPDATE,
        ADD BLOCK PREDICATE [Security].[fn_LabOwnerPredicate]([TenantId], [OwnerUserId])
            ON [dbo].[UserPasskeys] AFTER UPDATE,
        ADD BLOCK PREDICATE [Security].[fn_LabOwnerPredicate]([TenantId], [OwnerUserId])
            ON [dbo].[UserPasskeys] BEFORE DELETE;
END;

COMMIT TRANSACTION;
