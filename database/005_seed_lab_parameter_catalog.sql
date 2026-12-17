/*
Seed canonical laboratory parameters and aliases from:
database/catalog/lab-parameters-v1.json

Idempotent: inserts missing rows and updates catalog-owned descriptive fields.
It never deletes parameters or aliases and never changes existing LabValues.
Run 004_add_lab_parameter_metadata.sql first.
*/
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.LabParameters', N'U') IS NULL OR OBJECT_ID(N'dbo.LabParameterAliases', N'U') IS NULL
    THROW 51000, 'Lab parameter catalog tables are missing. Run 001_create_schema.sql first.', 1;

IF COL_LENGTH(N'dbo.LabParameters', N'Category') IS NULL OR COL_LENGTH(N'dbo.LabParameters', N'Specimen') IS NULL
    THROW 51001, 'Run 004_add_lab_parameter_metadata.sql before this seed.', 1;

CREATE TABLE #ParameterCatalog
(
    CanonicalName nvarchar(150) NOT NULL,
    NormalizedName nvarchar(150) NOT NULL PRIMARY KEY,
    Category nvarchar(80) NOT NULL,
    Specimen nvarchar(120) NOT NULL
);

INSERT INTO #ParameterCatalog (CanonicalName, NormalizedName, Category, Specimen)
VALUES
    (N'Glükóz', N'glukoz', N'Szénhidrát-anyagcsere', N'vér'),
    (N'HbA1c', N'hba1c', N'Szénhidrát-anyagcsere', N'vér'),
    (N'Inzulin', N'inzulin', N'Szénhidrát-anyagcsere', N'vér'),
    (N'Triglicerid', N'triglicerid', N'Lipidanyagcsere', N'vér'),
    (N'Összkoleszterin', N'osszkoleszterin', N'Lipidanyagcsere', N'vér'),
    (N'HDL-koleszterin', N'hdl koleszterin', N'Lipidanyagcsere', N'vér'),
    (N'LDL-koleszterin', N'ldl koleszterin', N'Lipidanyagcsere', N'vér'),
    (N'Kreatinin (szérum)', N'kreatinin szerum', N'Vesefunkció', N'szérum'),
    (N'Kreatinin (vizelet)', N'kreatinin vizelet', N'Vesefunkció', N'vizelet'),
    (N'eGFR', N'egfr', N'Vesefunkció', N'vérből számított'),
    (N'Karbamid', N'karbamid', N'Vesefunkció', N'vér'),
    (N'Húgysav', N'hugysav', N'Vesefunkció', N'vér'),
    (N'Nátrium', N'natrium', N'Elektrolitok', N'vér'),
    (N'Kálium', N'kalium', N'Elektrolitok', N'vér'),
    (N'Klorid', N'klorid', N'Elektrolitok', N'vér'),
    (N'Kalcium', N'kalcium', N'Elektrolitok', N'vér'),
    (N'Magnézium', N'magnezium', N'Elektrolitok', N'vér'),
    (N'Foszfát', N'foszfat', N'Elektrolitok', N'vér'),
    (N'AST (GOT)', N'ast got', N'Májfunkció', N'vér'),
    (N'ALT (GPT)', N'alt gpt', N'Májfunkció', N'vér'),
    (N'Gamma-GT', N'gamma gt', N'Májfunkció', N'vér'),
    (N'Alkalikus foszfatáz', N'alkalikus foszfataz', N'Májfunkció', N'vér'),
    (N'Bilirubin (összes)', N'bilirubin osszes', N'Májfunkció', N'vér'),
    (N'Bilirubin (direkt)', N'bilirubin direkt', N'Májfunkció', N'vér'),
    (N'CRP', N'crp', N'Gyulladás', N'vér'),
    (N'Vörösvértestszám', N'vorosvertestszam', N'Vérkép', N'vér'),
    (N'Fehérvérsejtszám', N'feherversejtszam', N'Vérkép', N'vér'),
    (N'Hemoglobin', N'hemoglobin', N'Vérkép', N'vér'),
    (N'Hematokrit', N'hematokrit', N'Vérkép', N'vér'),
    (N'Trombocitaszám', N'trombocitaszam', N'Vérkép', N'vér'),
    (N'MCV', N'mcv', N'Vérkép', N'vér'),
    (N'MCH', N'mch', N'Vérkép', N'vér'),
    (N'MCHC', N'mchc', N'Vérkép', N'vér'),
    (N'RDW', N'rdw', N'Vérkép', N'vér'),
    (N'TSH', N'tsh', N'Pajzsmirigy', N'vér'),
    (N'Szabad T4', N'szabad t4', N'Pajzsmirigy', N'vér'),
    (N'Szabad T3', N'szabad t3', N'Pajzsmirigy', N'vér'),
    (N'Vas', N'vas', N'Vasanyagcsere', N'vér'),
    (N'Ferritin', N'ferritin', N'Vasanyagcsere', N'vér'),
    (N'Transzferrin', N'transzferrin', N'Vasanyagcsere', N'vér'),
    (N'B12-vitamin', N'b12 vitamin', N'Vitaminok', N'vér'),
    (N'D-vitamin (25-OH)', N'd vitamin 25 oh', N'Vitaminok', N'vér'),
    (N'Folsav', N'folsav', N'Vitaminok', N'vér');

MERGE dbo.LabParameters WITH (HOLDLOCK) AS target
USING #ParameterCatalog AS source
ON target.NormalizedName = source.NormalizedName
WHEN MATCHED THEN UPDATE SET
    target.CanonicalName = source.CanonicalName,
    target.Category = source.Category,
    target.Specimen = source.Specimen,
    target.IsActive = 1
WHEN NOT MATCHED THEN INSERT (CanonicalName, NormalizedName, Category, Specimen, IsActive)
    VALUES (source.CanonicalName, source.NormalizedName, source.Category, source.Specimen, 1);

CREATE TABLE #AliasCatalog
(
    NormalizedName nvarchar(150) NOT NULL,
    AliasName nvarchar(150) NOT NULL,
    NormalizedAlias nvarchar(150) NOT NULL PRIMARY KEY,
    LanguageCode nvarchar(10) NULL
);

INSERT INTO #AliasCatalog (NormalizedName, AliasName, NormalizedAlias, LanguageCode)
VALUES
    (N'glukoz', N'Glucose', N'glucose', N'en'),
    (N'glukoz', N'GLU', N'glu', N'und'),
    (N'glukoz', N'Vércukor', N'vercukor', N'hu'),
    (N'hba1c', N'Hemoglobin A1c', N'hemoglobin a1c', N'en'),
    (N'hba1c', N'Glycated hemoglobin', N'glycated hemoglobin', N'en'),
    (N'hba1c', N'Glikált hemoglobin', N'glikalt hemoglobin', N'hu'),
    (N'hba1c', N'HgbA1c', N'hgba1c', N'und'),
    (N'inzulin', N'Insulin', N'insulin', N'en'),
    (N'triglicerid', N'Trigliceridek', N'trigliceridek', N'hu'),
    (N'triglicerid', N'Triglyceride', N'triglyceride', N'en'),
    (N'triglicerid', N'Triglycerides', N'triglycerides', N'en'),
    (N'triglicerid', N'Trig', N'trig', N'und'),
    (N'osszkoleszterin', N'Total cholesterol', N'total cholesterol', N'en'),
    (N'osszkoleszterin', N'Cholesterol', N'cholesterol', N'en'),
    (N'osszkoleszterin', N'CHOL', N'chol', N'und'),
    (N'hdl koleszterin', N'HDL cholesterol', N'hdl cholesterol', N'en'),
    (N'hdl koleszterin', N'HDL-C', N'hdl c', N'und'),
    (N'hdl koleszterin', N'HDL', N'hdl', N'und'),
    (N'ldl koleszterin', N'LDL cholesterol', N'ldl cholesterol', N'en'),
    (N'ldl koleszterin', N'LDL-C', N'ldl c', N'und'),
    (N'ldl koleszterin', N'LDL', N'ldl', N'und'),
    (N'kreatinin szerum', N'Serum creatinine', N'serum creatinine', N'en'),
    (N'kreatinin szerum', N'Creatinine serum', N'creatinine serum', N'en'),
    (N'kreatinin szerum', N'Kreatinin', N'kreatinin', N'hu'),
    (N'kreatinin szerum', N'CREA', N'crea', N'und'),
    (N'kreatinin vizelet', N'Urine creatinine', N'urine creatinine', N'en'),
    (N'kreatinin vizelet', N'Urinary creatinine', N'urinary creatinine', N'en'),
    (N'kreatinin vizelet', N'Vizelet kreatinin', N'vizelet kreatinin', N'hu'),
    (N'egfr', N'eGFR-EPI', N'egfr epi', N'und'),
    (N'egfr', N'GFR estimated', N'gfr estimated', N'en'),
    (N'egfr', N'Estimated glomerular filtration rate', N'estimated glomerular filtration rate', N'en'),
    (N'karbamid', N'Urea', N'urea', N'en'),
    (N'karbamid', N'BUN', N'bun', N'und'),
    (N'karbamid', N'Karbamid-nitrogén', N'karbamid nitrogen', N'hu'),
    (N'hugysav', N'Uric acid', N'uric acid', N'en'),
    (N'hugysav', N'Urate', N'urate', N'en'),
    (N'hugysav', N'UA', N'ua', N'und'),
    (N'natrium', N'Sodium', N'sodium', N'en'),
    (N'natrium', N'Na', N'na', N'und'),
    (N'kalium', N'Potassium', N'potassium', N'en'),
    (N'kalium', N'K', N'k', N'und'),
    (N'klorid', N'Chloride', N'chloride', N'en'),
    (N'klorid', N'Cl', N'cl', N'und'),
    (N'kalcium', N'Calcium', N'calcium', N'en'),
    (N'kalcium', N'Ca', N'ca', N'und'),
    (N'magnezium', N'Magnesium', N'magnesium', N'en'),
    (N'magnezium', N'Mg', N'mg', N'und'),
    (N'foszfat', N'Phosphate', N'phosphate', N'en'),
    (N'foszfat', N'Inorganic phosphate', N'inorganic phosphate', N'en'),
    (N'foszfat', N'PO4', N'po4', N'und'),
    (N'ast got', N'Aspartate aminotransferase', N'aspartate aminotransferase', N'en'),
    (N'ast got', N'ASAT', N'asat', N'und'),
    (N'ast got', N'GOT', N'got', N'und'),
    (N'ast got', N'AST', N'ast', N'und'),
    (N'alt gpt', N'Alanine aminotransferase', N'alanine aminotransferase', N'en'),
    (N'alt gpt', N'ALAT', N'alat', N'und'),
    (N'alt gpt', N'GPT', N'gpt', N'und'),
    (N'alt gpt', N'ALT', N'alt', N'und'),
    (N'gamma gt', N'Gamma glutamyl transferase', N'gamma glutamyl transferase', N'en'),
    (N'gamma gt', N'GGT', N'ggt', N'und'),
    (N'gamma gt', N'γ-GT', N'gt', N'und'),
    (N'alkalikus foszfataz', N'Alkaline phosphatase', N'alkaline phosphatase', N'en'),
    (N'alkalikus foszfataz', N'ALP', N'alp', N'und'),
    (N'alkalikus foszfataz', N'AP', N'ap', N'und'),
    (N'bilirubin osszes', N'Total bilirubin', N'total bilirubin', N'en'),
    (N'bilirubin osszes', N'Bilirubin total', N'bilirubin total', N'en'),
    (N'bilirubin osszes', N'TBIL', N'tbil', N'und'),
    (N'bilirubin direkt', N'Direct bilirubin', N'direct bilirubin', N'en'),
    (N'bilirubin direkt', N'Conjugated bilirubin', N'conjugated bilirubin', N'en'),
    (N'bilirubin direkt', N'DBIL', N'dbil', N'und'),
    (N'crp', N'C-reactive protein', N'c reactive protein', N'en'),
    (N'crp', N'C reaktív protein', N'c reaktiv protein', N'hu'),
    (N'crp', N'CRP high sensitivity', N'crp high sensitivity', N'en'),
    (N'vorosvertestszam', N'Red blood cell count', N'red blood cell count', N'en'),
    (N'vorosvertestszam', N'Erythrocytes', N'erythrocytes', N'en'),
    (N'vorosvertestszam', N'RBC', N'rbc', N'und'),
    (N'vorosvertestszam', N'VVT', N'vvt', N'hu'),
    (N'feherversejtszam', N'White blood cell count', N'white blood cell count', N'en'),
    (N'feherversejtszam', N'Leukocytes', N'leukocytes', N'en'),
    (N'feherversejtszam', N'WBC', N'wbc', N'und'),
    (N'feherversejtszam', N'FVS', N'fvs', N'hu'),
    (N'hemoglobin', N'Haemoglobin', N'haemoglobin', N'en'),
    (N'hemoglobin', N'HGB', N'hgb', N'und'),
    (N'hematokrit', N'Hematocrit', N'hematocrit', N'en'),
    (N'hematokrit', N'Haematocrit', N'haematocrit', N'en'),
    (N'hematokrit', N'HCT', N'hct', N'und'),
    (N'trombocitaszam', N'Platelet count', N'platelet count', N'en'),
    (N'trombocitaszam', N'Thrombocytes', N'thrombocytes', N'en'),
    (N'trombocitaszam', N'PLT', N'plt', N'und'),
    (N'trombocitaszam', N'Trombociták', N'trombocitak', N'hu'),
    (N'mcv', N'Mean corpuscular volume', N'mean corpuscular volume', N'en'),
    (N'mcv', N'Átlagos vörösvértest-térfogat', N'atlagos vorosvertest terfogat', N'hu'),
    (N'mch', N'Mean corpuscular hemoglobin', N'mean corpuscular hemoglobin', N'en'),
    (N'mch', N'Átlagos hemoglobin-tartalom', N'atlagos hemoglobin tartalom', N'hu'),
    (N'mchc', N'Mean corpuscular hemoglobin concentration', N'mean corpuscular hemoglobin concentration', N'en'),
    (N'rdw', N'Red cell distribution width', N'red cell distribution width', N'en'),
    (N'rdw', N'Vörösvértest-eloszlási szélesség', N'vorosvertest eloszlasi szelesseg', N'hu'),
    (N'tsh', N'Thyroid stimulating hormone', N'thyroid stimulating hormone', N'en'),
    (N'tsh', N'Tireoidea-stimuláló hormon', N'tireoidea stimulalo hormon', N'hu'),
    (N'tsh', N'Tireotropin', N'tireotropin', N'hu'),
    (N'szabad t4', N'Free T4', N'free t4', N'en'),
    (N'szabad t4', N'FT4', N'ft4', N'und'),
    (N'szabad t3', N'Free T3', N'free t3', N'en'),
    (N'szabad t3', N'FT3', N'ft3', N'und'),
    (N'vas', N'Iron', N'iron', N'en'),
    (N'vas', N'Fe', N'fe', N'und'),
    (N'vas', N'Serum iron', N'serum iron', N'en'),
    (N'transzferrin', N'Transferrin', N'transferrin', N'en'),
    (N'b12 vitamin', N'Vitamin B12', N'vitamin b12', N'en'),
    (N'b12 vitamin', N'Cobalamin', N'cobalamin', N'en'),
    (N'b12 vitamin', N'Kobalamin', N'kobalamin', N'hu'),
    (N'b12 vitamin', N'B12', N'b12', N'und'),
    (N'd vitamin 25 oh', N'25-hydroxy vitamin D', N'25 hydroxy vitamin d', N'en'),
    (N'd vitamin 25 oh', N'25-OH-D', N'25 oh d', N'und'),
    (N'd vitamin 25 oh', N'Calcidiol', N'calcidiol', N'en'),
    (N'folsav', N'Folate', N'folate', N'en'),
    (N'folsav', N'Folic acid', N'folic acid', N'en'),
    (N'folsav', N'B9-vitamin', N'b9 vitamin', N'hu');

IF EXISTS
(
    SELECT 1
    FROM #AliasCatalog a
    INNER JOIN dbo.LabParameters p ON p.NormalizedName = a.NormalizedAlias
)
    THROW 51002, 'An alias conflicts with a canonical parameter name. Resolve the catalog collision before seeding.', 1;

IF EXISTS
(
    SELECT 1
    FROM #AliasCatalog a
    INNER JOIN dbo.LabParameters p ON p.NormalizedName = a.NormalizedName
    INNER JOIN dbo.LabParameterAliases existing ON existing.NormalizedAlias = a.NormalizedAlias
    WHERE existing.ParameterId <> p.ParameterId
)
    THROW 51003, 'An alias is already assigned to a different canonical parameter. Resolve the conflict before seeding.', 1;

MERGE dbo.LabParameterAliases WITH (HOLDLOCK) AS target
USING
(
    SELECT p.ParameterId, a.AliasName, a.NormalizedAlias, a.LanguageCode
    FROM #AliasCatalog a
    INNER JOIN dbo.LabParameters p ON p.NormalizedName = a.NormalizedName
) AS source
ON target.NormalizedAlias = source.NormalizedAlias
WHEN MATCHED THEN UPDATE SET
    target.ParameterId = source.ParameterId,
    target.AliasName = source.AliasName,
    target.LanguageCode = source.LanguageCode
WHEN NOT MATCHED THEN INSERT (ParameterId, AliasName, NormalizedAlias, LanguageCode)
    VALUES (source.ParameterId, source.AliasName, source.NormalizedAlias, source.LanguageCode);

COMMIT TRANSACTION;
