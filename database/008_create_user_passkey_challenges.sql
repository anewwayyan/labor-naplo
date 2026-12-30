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

IF NOT EXISTS
(
    SELECT 1
    FROM sys.security_predicates sp
    INNER JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.name = N'LabOwnerIsolation'
      AND p.schema_id = SCHEMA_ID(N'Security')
      AND sp.target_object_id = OBJECT_ID(N'dbo.UserPasskeyChallenges')
)
BEGIN
    ALTER SECURITY POLICY [Security].[LabOwnerIsolation]
        ADD FILTER PREDICATE [Security].[fn_LabOwnerPredicate]([TenantId], [OwnerUserId])
            ON [dbo].[UserPasskeyChallenges],
        ADD BLOCK PREDICATE [Security].[fn_LabOwnerPredicate]([TenantId], [OwnerUserId]) AFTER INSERT,
        ADD BLOCK PREDICATE [Security].[fn_LabOwnerPredicate]([TenantId], [OwnerUserId]) BEFORE DELETE;
END;

COMMIT TRANSACTION;
