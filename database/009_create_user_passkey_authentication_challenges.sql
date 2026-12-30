/*
Leletke - pre-authentication WebAuthn challenge storage
Migration: 009_create_user_passkey_authentication_challenges.sql
Target: labor-naplo-db

Run after 007_create_user_passkeys.sql and 008_create_user_passkey_challenges.sql.

Authentication challenges are created before the user is authenticated, so this
table intentionally does NOT use the owner-scoped LabOwnerIsolation policy.
It contains only short-lived, single-use random challenges and no user data.

The API must:
- generate cryptographically random WebAuthn challenges;
- return only the opaque ChallengeId and WebAuthn options to the browser;
- atomically consume a challenge once during verification;
- reject expired or missing challenges;
- rate-limit unauthenticated authentication attempts.

The credential lookup procedure is deliberately narrow. It runs as the schema
owner to cross the UserPasskeys RLS boundary only for an exact credential ID.
It returns public credential material and the owning identity to the API. The
API must verify the WebAuthn assertion before issuing any application session.
*/

SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF DATABASE_PRINCIPAL_ID(N'labornaplo_app_role') IS NULL
    THROW 51021, 'The labornaplo_app_role database role is required.', 1;

IF OBJECT_ID(N'dbo.UserPasskeys', N'U') IS NULL
    THROW 51022, 'Run database/007_create_user_passkeys.sql before this migration.', 1;

IF SCHEMA_ID(N'Security') IS NULL
    THROW 51023, 'The Security schema is required.', 1;

/* No RLS: the user identity is not known when authentication begins. */
IF OBJECT_ID(N'dbo.UserPasskeyAuthenticationChallenges', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.UserPasskeyAuthenticationChallenges
    (
        ChallengeId uniqueidentifier NOT NULL
            CONSTRAINT DF_UserPasskeyAuthenticationChallenges_Id DEFAULT (NEWID()),
        Challenge varchar(128) COLLATE Latin1_General_100_BIN2 NOT NULL,
        CreatedAt datetime2(3) NOT NULL
            CONSTRAINT DF_UserPasskeyAuthenticationChallenges_CreatedAt DEFAULT (SYSUTCDATETIME()),
        ExpiresAt datetime2(3) NOT NULL,
        CONSTRAINT PK_UserPasskeyAuthenticationChallenges
            PRIMARY KEY (ChallengeId),
        CONSTRAINT UQ_UserPasskeyAuthenticationChallenges_Challenge
            UNIQUE (Challenge),
        CONSTRAINT CK_UserPasskeyAuthenticationChallenges_Expiry
            CHECK (ExpiresAt > CreatedAt)
    );

    CREATE INDEX IX_UserPasskeyAuthenticationChallenges_ExpiresAt
        ON dbo.UserPasskeyAuthenticationChallenges (ExpiresAt);
END;

/*
A discoverable passkey assertion arrives before an Entra identity is available.
This narrowly scoped procedure resolves the credential ID to its stored public
key and owner. EXECUTE AS OWNER allows this one lookup to cross UserPasskeys RLS;
the application role receives no direct cross-user SELECT permission.
*/
EXEC sys.sp_executesql N'
CREATE OR ALTER PROCEDURE [Security].[GetPasskeyForAuthentication]
    @CredentialId varchar(1024) COLLATE Latin1_General_100_BIN2
WITH EXECUTE AS OWNER
AS
BEGIN
    SET NOCOUNT ON;

    IF @CredentialId IS NULL OR LEN(@CredentialId) = 0
        THROW 51024, ''A credential ID is required.'', 1;

    SELECT TOP (1)
        PasskeyId,
        TenantId,
        OwnerUserId,
        CredentialId,
        PublicKey,
        SignCount,
        Transports,
        DeviceType,
        BackedUp
    FROM dbo.UserPasskeys
    WHERE CredentialId = @CredentialId;
END;
';

GRANT SELECT, INSERT, DELETE
    ON OBJECT::dbo.UserPasskeyAuthenticationChallenges
    TO [labornaplo_app_role];

GRANT EXECUTE
    ON OBJECT::Security.GetPasskeyForAuthentication
    TO [labornaplo_app_role];

COMMIT TRANSACTION;
