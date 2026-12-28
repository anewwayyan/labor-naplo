/*
Leletke - encrypted TAJ identifier
Migration: 006_add_encrypted_taj.sql
Run manually after 003_create_user_profiles.sql.
TAJ values are encrypted by the Functions API with AES-256-GCM before SQL storage.
Set TAJ_ENCRYPTION_KEY in the Functions App settings before enabling the endpoint.
*/

SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF COL_LENGTH(N'dbo.UserProfiles', N'TajEncrypted') IS NULL
  ALTER TABLE dbo.UserProfiles ADD TajEncrypted nvarchar(128) NULL;
IF COL_LENGTH(N'dbo.UserProfiles', N'TajIv') IS NULL
  ALTER TABLE dbo.UserProfiles ADD TajIv nvarchar(32) NULL;
IF COL_LENGTH(N'dbo.UserProfiles', N'TajAuthTag') IS NULL
  ALTER TABLE dbo.UserProfiles ADD TajAuthTag nvarchar(32) NULL;
IF COL_LENGTH(N'dbo.UserProfiles', N'TajChangeCount') IS NULL
  ALTER TABLE dbo.UserProfiles ADD TajChangeCount tinyint NOT NULL
    CONSTRAINT DF_UserProfiles_TajChangeCount DEFAULT (0) WITH VALUES;

IF NOT EXISTS (
  SELECT 1 FROM sys.check_constraints
  WHERE name = N'CK_UserProfiles_TajChangeCount'
    AND parent_object_id = OBJECT_ID(N'dbo.UserProfiles')
)
  ALTER TABLE dbo.UserProfiles WITH CHECK
    ADD CONSTRAINT CK_UserProfiles_TajChangeCount CHECK (TajChangeCount BETWEEN 0 AND 2);

GRANT SELECT, INSERT ON OBJECT::dbo.UserProfiles TO [labornaplo_app_role];
GRANT UPDATE (TajEncrypted, TajIv, TajAuthTag, TajChangeCount, UpdatedAt)
  ON OBJECT::dbo.UserProfiles TO [labornaplo_app_role];

COMMIT TRANSACTION;
