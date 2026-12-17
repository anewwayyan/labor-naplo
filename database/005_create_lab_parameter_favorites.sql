/*
Per-user laboratory parameter favorites.
Favorites are isolated by tenant and authenticated owner.
No existing LabValues or reports are modified.
*/
SET XACT_ABORT ON;
BEGIN TRANSACTION;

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

COMMIT TRANSACTION;
