/*
Add searchable catalog metadata to LabParameters.
Safe additive migration; does not change existing lab values.
*/
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.LabParameters', N'U') IS NULL
    THROW 51000, 'dbo.LabParameters does not exist. Run 001_create_schema.sql first.', 1;

IF COL_LENGTH(N'dbo.LabParameters', N'Category') IS NULL
    ALTER TABLE dbo.LabParameters ADD Category nvarchar(80) NULL;

IF COL_LENGTH(N'dbo.LabParameters', N'Specimen') IS NULL
    ALTER TABLE dbo.LabParameters ADD Specimen nvarchar(120) NULL;

COMMIT TRANSACTION;
