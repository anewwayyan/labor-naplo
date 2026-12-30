/*
Leletke - opaque, revocable seven-day application sessions and passkey login throttling
Migration: 010_create_app_sessions.sql
Target: labor-naplo-db

Run after 009_create_user_passkey_authentication_challenges.sql.
The session and pre-authentication rate-limit tables intentionally have no RLS:
their stored procedures are narrowly scoped and execute as owner. The API role
receives EXECUTE only, never direct table access.
*/
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF DATABASE_PRINCIPAL_ID(N'labornaplo_app_role') IS NULL
    THROW 51031, 'The labornaplo_app_role database role is required.', 1;
IF SCHEMA_ID(N'Security') IS NULL
    THROW 51032, 'The Security schema is required.', 1;
IF OBJECT_ID(N'dbo.UserPasskeyAuthenticationChallenges', N'U') IS NULL
    THROW 51033, 'Run migration 009 before this migration.', 1;

IF OBJECT_ID(N'dbo.AppSessions', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AppSessions
    (
        SessionId uniqueidentifier NOT NULL
            CONSTRAINT DF_AppSessions_Id DEFAULT (NEWSEQUENTIALID()),
        TenantId uniqueidentifier NOT NULL,
        OwnerUserId uniqueidentifier NOT NULL,
        TokenHash binary(32) NOT NULL,
        CreatedAt datetime2(3) NOT NULL
            CONSTRAINT DF_AppSessions_CreatedAt DEFAULT (SYSUTCDATETIME()),
        ExpiresAt datetime2(3) NOT NULL,
        RevokedAt datetime2(3) NULL,
        CONSTRAINT PK_AppSessions PRIMARY KEY (SessionId),
        CONSTRAINT UQ_AppSessions_TokenHash UNIQUE (TokenHash),
        CONSTRAINT CK_AppSessions_Expiry CHECK (ExpiresAt > CreatedAt)
    );
    CREATE INDEX IX_AppSessions_Owner_ExpiresAt
        ON dbo.AppSessions (TenantId, OwnerUserId, ExpiresAt);
END;

IF OBJECT_ID(N'dbo.PasskeyAuthenticationAttempts', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.PasskeyAuthenticationAttempts
    (
        AttemptId bigint IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_PasskeyAuthenticationAttempts PRIMARY KEY,
        IpHash binary(32) NOT NULL,
        AttemptedAt datetime2(3) NOT NULL
            CONSTRAINT DF_PasskeyAuthenticationAttempts_AttemptedAt DEFAULT (SYSUTCDATETIME())
    );
    CREATE INDEX IX_PasskeyAuthenticationAttempts_IpHash_AttemptedAt
        ON dbo.PasskeyAuthenticationAttempts (IpHash, AttemptedAt);
    CREATE INDEX IX_PasskeyAuthenticationAttempts_AttemptedAt
        ON dbo.PasskeyAuthenticationAttempts (AttemptedAt);
END;

EXEC sys.sp_executesql N'
CREATE OR ALTER PROCEDURE Security.CreateAppSession
    @TenantId uniqueidentifier,
    @OwnerUserId uniqueidentifier,
    @TokenHash binary(32)
WITH EXECUTE AS OWNER
AS
BEGIN
    SET NOCOUNT ON;
    IF @TenantId IS NULL OR @OwnerUserId IS NULL OR @TokenHash IS NULL
        THROW 51034, ''A verified owner and token hash are required.'', 1;

    DECLARE @Now datetime2(3) = SYSUTCDATETIME();
    DELETE FROM dbo.AppSessions
    WHERE ExpiresAt < DATEADD(DAY, -30, @Now)
       OR RevokedAt < DATEADD(DAY, -30, @Now);

    INSERT INTO dbo.AppSessions (TenantId, OwnerUserId, TokenHash, ExpiresAt)
    OUTPUT inserted.SessionId AS SessionId, inserted.ExpiresAt AS ExpiresAt
    VALUES (@TenantId, @OwnerUserId, @TokenHash, DATEADD(DAY, 7, @Now));
END;
';

EXEC sys.sp_executesql N'
CREATE OR ALTER PROCEDURE Security.GetAppSession
    @TokenHash binary(32)
WITH EXECUTE AS OWNER
AS
BEGIN
    SET NOCOUNT ON;
    IF @TokenHash IS NULL RETURN;

    SELECT TOP (1)
        TenantId,
        OwnerUserId,
        ExpiresAt
    FROM dbo.AppSessions
    WHERE TokenHash = @TokenHash
      AND RevokedAt IS NULL
      AND ExpiresAt > SYSUTCDATETIME();
END;
';

EXEC sys.sp_executesql N'
CREATE OR ALTER PROCEDURE Security.RevokeAppSession
    @TokenHash binary(32)
WITH EXECUTE AS OWNER
AS
BEGIN
    SET NOCOUNT ON;
    IF @TokenHash IS NULL RETURN;

    UPDATE dbo.AppSessions
    SET RevokedAt = SYSUTCDATETIME()
    WHERE TokenHash = @TokenHash
      AND RevokedAt IS NULL;
END;
';

EXEC sys.sp_executesql N'
CREATE OR ALTER PROCEDURE Security.RecordPasskeyAuthenticationAttempt
    @IpHash binary(32)
WITH EXECUTE AS OWNER
AS
BEGIN
    SET NOCOUNT ON;
    IF @IpHash IS NULL
        THROW 51035, ''An IP hash is required.'', 1;

    DECLARE @Now datetime2(3) = SYSUTCDATETIME();
    DECLARE @AttemptCount bigint;
    DECLARE @Allowed bit = 0;

    BEGIN TRANSACTION;

    SELECT @AttemptCount = COUNT_BIG(1)
    FROM dbo.PasskeyAuthenticationAttempts WITH (UPDLOCK, HOLDLOCK)
    WHERE IpHash = @IpHash
      AND AttemptedAt >= DATEADD(MINUTE, -15, @Now);

    IF @AttemptCount < 20
    BEGIN
        INSERT INTO dbo.PasskeyAuthenticationAttempts (IpHash, AttemptedAt)
        VALUES (@IpHash, @Now);
        SET @Allowed = 1;
    END;

    DELETE TOP (500) FROM dbo.PasskeyAuthenticationAttempts
    WHERE AttemptedAt < DATEADD(DAY, -1, @Now);

    COMMIT TRANSACTION;
    SELECT @Allowed AS Allowed;
END;
';

GRANT EXECUTE ON OBJECT::Security.CreateAppSession TO [labornaplo_app_role];
GRANT EXECUTE ON OBJECT::Security.GetAppSession TO [labornaplo_app_role];
GRANT EXECUTE ON OBJECT::Security.RevokeAppSession TO [labornaplo_app_role];
GRANT EXECUTE ON OBJECT::Security.RecordPasskeyAuthenticationAttempt TO [labornaplo_app_role];

COMMIT TRANSACTION;
