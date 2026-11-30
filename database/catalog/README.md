# Labor parameter catalog

The versioned source of truth for canonical laboratory parameter names and their accepted aliases is `lab-parameters-v1.json`.

## Current scope

This is the first curated tranche, not the complete catalog. It deliberately starts with common blood chemistry, blood count, thyroid, iron and vitamin parameters. The catalog will be expanded in reviewed batches toward the planned ~200 canonical parameters and ~800 aliases.

## Matching rules

- Canonical names are the stable Hungarian display names.
- Aliases include verified Hungarian/English names and common abbreviations.
- Plurals and spelling variants may be listed explicitly (for example, `Trigliceridek`).
- Lookup normalization is case-insensitive, removes accents, collapses whitespace and ignores harmless punctuation.
- Normalization collisions are not allowed, even if the colliding strings look like harmless variants. Each normalized alias must map to exactly one canonical parameter.
- Do not use fuzzy matching to auto-approve a result.
- Do not merge parameters solely because their names look similar. Keep specimen-specific measurements separate (for example, serum and urine creatinine).
- Ambiguous abbreviations and aliases that could refer to a different analyte must not be added without review.

## Deployment

The JSON catalog is source data only. It does not modify Azure SQL by itself. A separate idempotent SQL seed migration and API lookup integration will be added after the catalog format and initial entries are reviewed and validated. No production database changes are made by editing this file.
