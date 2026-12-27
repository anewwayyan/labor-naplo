/*
Per-user laboratory parameter favorites.
Favorites are isolated by tenant and authenticated owner.
No existing LabValues or reports are modified.

Prerequisites:
- Run 001_create_schema.sql.
- Run 002_enable_row_level_security.sql.
- Run 003_create_user_profiles.sql.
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

IF OBJECT_ID(N'dbo.LabParameterFavorites', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.LabParameterFavorites
    (
        FavoriteId uniqueidentifier NOT NULL CONSTRAINT DF_LabParameterFavorites_Id DEFAULT (NEWSEQUENTIALID()),
        TenantId uniqueidentifier NOT NULL,
        OwnerUserId uniqueidentifier NOT NULL,
        NormalizedName nvarchar(150) NOT NULL,
        DisplayName nvarchar(200) NOT NULL,
        CreatedAt datetime2(3) NOT NULL CONSTRAINT DF_LabParameterFavorites_CreatedAt DEFAULT (SYSUTCDATETIME()),
        UpdatedAt datetime2(3) NOT NULL CONSTRAINT DF_LabParameterFavorites_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_LabParameterFavorites PRIMARY KEY (FavoriteId),
        CONSTRAINT UQ_LabParameterFavorites_Owner_Name UNIQUE (TenantId, OwnerUserId, NormalizedName)
    );

    CREATE INDEX IX_LabParameterFavorites_Owner
        ON dbo.LabParameterFavorites (TenantId, OwnerUserId, DisplayName);
END;

GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::dbo.LabParameterFavorites TO [labornaplo_app_role];
DENY UPDATE (TenantId, OwnerUserId) ON OBJECT::dbo.LabParameterFavorites TO [labornaplo_app_role];

IF NOT EXISTS
(
    SELECT 1
    FROM sys.security_predicates sp
    INNER JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.name = N'LabOwnerIsolation'
      AND p.schema_id = SCHEMA_ID(N'Security')
      AND sp.target_object_id = OBJECT_ID(N'dbo.LabParameterFavorites')
)
BEGIN
    ALTER SECURITY POLICY [Security].[LabOwnerIsolation]
        ADD FILTER PREDICATE [Security].[fn_LabOwnerPredicate]([TenantId], [OwnerUserId])
            ON [dbo].[LabParameterFavorites],
        ADD BLOCK PREDICATE [Security].[fn_LabOwnerPredicate]([TenantId], [OwnerUserId])
            ON [dbo].[LabParameterFavorites] AFTER INSERT,
        ADD BLOCK PREDICATE [Security].[fn_LabOwnerPredicate]([TenantId], [OwnerUserId])
            ON [dbo].[LabParameterFavorites] BEFORE UPDATE,
        ADD BLOCK PREDICATE [Security].[fn_LabOwnerPredicate]([TenantId], [OwnerUserId])
            ON [dbo].[LabParameterFavorites] AFTER UPDATE,
        ADD BLOCK PREDICATE [Security].[fn_LabOwnerPredicate]([TenantId], [OwnerUserId])
            ON [dbo].[LabParameterFavorites] BEFORE DELETE;
END;

COMMIT TRANSACTION;
