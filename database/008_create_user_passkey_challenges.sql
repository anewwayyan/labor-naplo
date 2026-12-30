/*
Leletke - short-lived WebAuthn registration challenge storage
Migration: 008_create_user_passkey_challenges.sql
Target: labor-naplo-db

Run after 007_create_user_passkeys.sql. The API sets tenant and owner
SESSION_CONTEXT values only from a verified Entra External ID token.
Challenges are short-lived, single-use, and scoped to owner and purpose.
*/

SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.UserPasskeys', N'U') IS NULL
    THROW 51011, 'Run database/007_create_user_passkeys.sql before this migration.', 1;

IF DATABASE_PRINCIPAL_ID(N'labornaplo_app_role') IS NULL
    THROW 51012, 'The labornaplo_app_role database role is required.', 1;

IF OBJECT_ID(N'Security.fn_LabOwnerPredicate') IS NULL
    THROW 51013, 'The Security.fn_LabOwnerPredicate function is required.', 1;

IF NOT EXISTS
(
    SELECT 1
    FROM sys.security_policies
    WHERE name = N'LabOwnerIsolation'
      AND schema_id = SCHEMA_ID(N'Security')
      AND is_enabled = 1
)
    THROW 51014, 'The enabled Security.LabOwnerIsolation policy is required.', 1;

/* Create the challenge table before adding its RLS predicates. */
IF OBJECT_ID(N'dbo.UserPasskeyChallenges', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.UserPasskeyChallenges
    (
        ChallengeId uniqueidentifier NOT NULL
            CONSTRAINT DF_UserPasskeyChallenges_Id DEFAULT (NEWSEQUENTIALID()),
        TenantId uniqueidentifier NOT NULL,
        OwnerUserId uniqueidentifier NOT NULL,
        Purpose nvarchar(20) NOT NULL,
        Challenge varchar(128) COLLATE Latin1_General_100_BIN2 NOT NULL,
        CreatedAt datetime2(3) NOT NULL
            CONSTRAINT DF_UserPasskeyChallenges_CreatedAt DEFAULT (SYSUTCDATETIME()),
        ExpiresAt datetime2(3) NOT NULL,
        CONSTRAINT PK_UserPasskeyChallenges PRIMARY KEY (ChallengeId),
        CONSTRAINT UQ_UserPasskeyChallenges_OwnerPurpose UNIQUE (TenantId, OwnerUserId, Purpose),
        CONSTRAINT CK_UserPasskeyChallenges_Purpose CHECK (Purpose IN (N'registration')),
        CONSTRAINT CK_UserPasskeyChallenges_Expiry CHECK (ExpiresAt > CreatedAt)
    );
END;

/* Add each predicate independently so reruns can safely resume. */
IF NOT EXISTS
(
    SELECT 1
    FROM sys.security_predicates sp
    INNER JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.name = N'LabOwnerIsolation'
      AND p.schema_id = SCHEMA_ID(N'Security')
      AND sp.target_object_id = OBJECT_ID(N'dbo.UserPasskeyChallenges')
      AND sp.predicate_type_desc = N'FILTER'
)
BEGIN
    ALTER SECURITY POLICY [Security].[LabOwnerIsolation]
        ADD FILTER PREDICATE [Security].[fn_LabOwnerPredicate]([TenantId], [OwnerUserId])
        ON [dbo].[UserPasskeyChallenges];
END;

IF NOT EXISTS
(
    SELECT 1
    FROM sys.security_predicates sp
    INNER JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.name = N'LabOwnerIsolation'
      AND p.schema_id = SCHEMA_ID(N'Security')
      AND sp.target_object_id = OBJECT_ID(N'dbo.UserPasskeyChallenges')
      AND sp.predicate_type_desc = N'BLOCK'
      AND sp.operation_desc = N'AFTER INSERT'
)
BEGIN
    ALTER SECURITY POLICY [Security].[LabOwnerIsolation]
        ADD BLOCK PREDICATE [Security].[fn_LabOwnerPredicate]([TenantId], [OwnerUserId])
        ON [dbo].[UserPasskeyChallenges] AFTER INSERT;
END;

IF NOT EXISTS
(
    SELECT 1
    FROM sys.security_predicates sp
    INNER JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.name = N'LabOwnerIsolation'
      AND p.schema_id = SCHEMA_ID(N'Security')
      AND sp.target_object_id = OBJECT_ID(N'dbo.UserPasskeyChallenges')
      AND sp.predicate_type_desc = N'BLOCK'
      AND sp.operation_desc = N'BEFORE DELETE'
)
BEGIN
    ALTER SECURITY POLICY [Security].[LabOwnerIsolation]
        ADD BLOCK PREDICATE [Security].[fn_LabOwnerPredicate]([TenantId], [OwnerUserId])
        ON [dbo].[UserPasskeyChallenges] BEFORE DELETE;
END;

GRANT SELECT, INSERT, DELETE
    ON OBJECT::dbo.UserPasskeyChallenges TO [labornaplo_app_role];

COMMIT TRANSACTION;
