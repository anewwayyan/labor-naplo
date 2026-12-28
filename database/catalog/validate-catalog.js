
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const catalogPath = path.join(__dirname, 'lab-parameters-v1.json');
const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));

function normalize(value) {
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function validateCatalog(data) {
  if (!Array.isArray(data.parameters) || data.parameters.length === 0) {
    throw new Error('Catalog must contain at least one parameter.');
  }

  const seen = new Map();
  let aliasCount = 0;

  for (const parameter of data.parameters) {
    if (!parameter.canonicalName || !parameter.category || !parameter.specimen) {
      throw new Error('Each parameter requires canonicalName, category and specimen.');
    }

    const canonicalKey = normalize(parameter.canonicalName);
    if (!canonicalKey) {
      throw new Error('Canonical name normalizes to an empty value.');
    }

    if (seen.has(canonicalKey)) {
      throw new Error(`Duplicate normalized name "${canonicalKey}": ${seen.get(canonicalKey)} / ${parameter.canonicalName}`);
    }

    seen.set(canonicalKey, parameter.canonicalName);

    if (!Array.isArray(parameter.aliases)) {
      throw new Error(`Aliases must be an array: ${parameter.canonicalName}`);
    }

    for (const alias of parameter.aliases) {
      if (!Array.isArray(alias) || alias.length !== 2 || !alias[0] || !alias[1]) {
        throw new Error(`Each alias must be [name, languageCode]: ${parameter.canonicalName}`);
      }

      const aliasKey = normalize(alias[0]);

      if (!aliasKey) {
        throw new Error(`Alias normalizes to an empty value: ${JSON.stringify(alias[0])}`);
      }

      if (seen.has(aliasKey)) {
        throw new Error(`Duplicate normalized alias/name "${aliasKey}": ${seen.get(aliasKey)} / ${parameter.canonicalName} <= ${alias[0]}`);
      }

      seen.set(aliasKey, `${parameter.canonicalName} <= ${alias[0]}`);
      aliasCount += 1;
    }
  }

  return {
    parameterCount: data.parameters.length,
    aliasCount
  };
}

try {
  const result = validateCatalog(catalog);
  process.stdout.write(
    `Catalog valid: ${result.parameterCount} canonical parameters, ${result.aliasCount} aliases.\n`
  );
} catch (error) {
  process.stderr.write(`Catalog validation failed: ${error.message}\n`);
  process.exitCode = 1;
}
