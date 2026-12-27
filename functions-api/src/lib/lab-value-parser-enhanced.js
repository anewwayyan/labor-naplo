'use strict';

const { parseLabLine, isNonParameterName } = require('./lab-value-parser');

const NUMBER = '-?\\d{1,8}(?:[.,]\\d{1,6})?';
const FIELD_LABEL = /^(?:vizsgálat(?: neve)?|eredmény|eredmeny|mértékegység|mertekegyseg|referencia(?:[-\s]?tartomány|[-\s]?tartom(?:ány)?)?|egység|unit|result|test name)$/i;
const METADATA_LINE = /^(?:oldal|page|dátum|date|azonosító|taj|szül|születési|született|cím|lakcím|telefon|fax|lelet|laboratórium|vizsgálati eredmények)\b/i;
const REPORT_FOOTER_LINE = /^(?:budapest|[\p{L}][\p{L} .'-]{1,60}),?\s+\d{4}\.\s*\d{1,2}\.\s*\d{1,2}\.?$/iu;

function isVersionedTechnicalIdentifierFooter(value) {
  const match = String(value || '').trim().match(/^(.*?)\\s*\\(\\s*ver\\b.*\\)$/i);
  return Boolean(match && isNonParameterName(match[1]));
}


const HUNGARIAN_MONTHS = {
  januar: 1, februar: 2, marcius: 3, aprilis: 4, majus: 5, junius: 6,
  julius: 7, augusztus: 8, szeptember: 9, oktober: 10, november: 11, december: 12
};

function validIsoDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return [String(year).padStart(4, '0'), String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
}

function parseSampleDateText(value) {
  const text = String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ').trim().toLocaleLowerCase('hu-HU');
  let match = text.match(/\b(20\d{2})[.\/\- ]+([01]?\d)[.\/\- ]+([0-3]?\d)\.?\b/);
  if (match) return validIsoDate(Number(match[1]), Number(match[2]), Number(match[3]));
  match = text.match(/\b([0-3]?\d)[.\/\- ]+([01]?\d)[.\/\- ]+(20\d{2})\.?\b/);
  if (match) return validIsoDate(Number(match[3]), Number(match[2]), Number(match[1]));
  match = text.match(/\b(20\d{2})\.?\s+([a-z]+)\s+([0-3]?\d)\.?/);
  if (match && HUNGARIAN_MONTHS[match[2]]) {
    return validIsoDate(Number(match[1]), HUNGARIAN_MONTHS[match[2]], Number(match[3]));
  }
  return null;
}

function extractSampleDate(analyzeResult) {
  const lines = [];
  for (const page of (Array.isArray(analyzeResult?.pages) ? analyzeResult.pages : [])) {
    for (const line of (Array.isArray(page.lines) ? page.lines : [])) lines.push(String(line?.content || '').trim());
  }
  const labels = /\b(?:mintav[eé]tel(?:i)?(?:\s+d[aá]tum[aá])?|minta\s+lev[eé]tele|v[eé]rv[eé]tel(?:i)?(?:\s+d[aá]tum[aá])?)\b/i;
  for (let index = 0; index < lines.length; index++) {
    if (!labels.test(lines[index])) continue;
    const sameLine = parseSampleDateText(lines[index]);
    if (sameLine) return sameLine;
    for (let offset = 1; offset <= 2 && index + offset < lines.length; offset++) {
      const next = lines[index + offset];
      if (!next) continue;
      const date = parseSampleDateText(next);
      if (date) return date;
      if (/^[\p{L}][^0-9]{0,40}$/u.test(next)) break;
    }
  }
  return null;
}
function normalizeParameterName(value) {
  return String(value || '')
    .replace(/\s*:unselected:?\s*$/i, '')
    .replace(/^\s*[-–—•]\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function numberOf(value) {
  const normalized = String(value || '').replace(/\s/g, '').replace(',', '.');
  if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) return null;
  const result = Number(normalized);
  return Number.isFinite(result) ? result : null;
}

function parseReference(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  const compound = text.match(new RegExp('([<>≤≥])\\s*(' + NUMBER + ')\\s*(?:és|and)\\s*([<>≤≥])\\s*(' + NUMBER + ')', 'i'));
  if (compound) {
    const a = numberOf(compound[2]);
    const b = numberOf(compound[4]);
    const lower = [{ op: compound[1], n: a }, { op: compound[3], n: b }].find(x => x.op === '>' || x.op === '≥');
    const upper = [{ op: compound[1], n: a }, { op: compound[3], n: b }].find(x => x.op === '<' || x.op === '≤');
    if (!lower || !upper || lower.n === null || upper.n === null || lower.n > upper.n) return null;
    return { referenceRange: text, referenceLow: lower.n, referenceHigh: upper.n };
  }
  const limit = text.match(new RegExp('^([<>≤≥])\\s*(' + NUMBER + ')'));
  if (limit) {
    const n = numberOf(limit[2]);
    if (n === null) return null;
    return {
      referenceRange: limit[1] + limit[2].replace(',', '.'),
      referenceLow: limit[1] === '>' || limit[1] === '≥' ? n : null,
      referenceHigh: limit[1] === '<' || limit[1] === '≤' ? n : null
    };
  }
  const openLower = text.match(new RegExp('^(' + NUMBER + ')\\s*(?:-|–|—)\\s*$'));
  if (openLower) {
    const low = numberOf(openLower[1]);
    return low === null ? null : { referenceRange: openLower[1].replace(',', '.') + ' –', referenceLow: low, referenceHigh: null };
  }
  const openUpper = text.match(new RegExp('^(?:-|–|—)\\s*(' + NUMBER + ')$'));
  if (openUpper) {
    const high = numberOf(openUpper[1]);
    return high === null ? null : { referenceRange: '– ' + openUpper[1].replace(',', '.'), referenceLow: null, referenceHigh: high };
  }
  const range = text.match(new RegExp('(' + NUMBER + ')\\s*(?:-|–|—|\\bto\\b)\\s*(' + NUMBER + ')', 'i'));
  if (range) {
    const low = numberOf(range[1]);
    const high = numberOf(range[2]);
    if (low === null || high === null || low > high) return null;
    return { referenceRange: range[0].replace(/\s*(?:-|–|—|\bto\b)\s*/i, '–'), referenceLow: low, referenceHigh: high };
  }
  return null;
}

function isOutsideReference(value, reference) {
  if (value === null || value === undefined) return null;
  const text = String(reference.referenceRange || '').trim();
  const compound = text.match(new RegExp('([<>≤≥])\\s*(' + NUMBER + ')\\s*(?:és|and)\\s*([<>≤≥])\\s*(' + NUMBER + ')', 'i'));
  if (compound) {
    const limits = [
      { operator: compound[1], value: numberOf(compound[2]) },
      { operator: compound[3], value: numberOf(compound[4]) }
    ];
    return limits.some(limit =>
      (limit.operator === '>' && value <= limit.value) ||
      (limit.operator === '≥' && value < limit.value) ||
      (limit.operator === '<' && value >= limit.value) ||
      (limit.operator === '≤' && value > limit.value)
    );
  }
  const single = text.match(/^([<>≤≥])\s*(-?\d+(?:[.,]\d+)?)/);
  if (single) {
    const limit = numberOf(single[2]);
    return single[1] === '>' ? value <= limit
      : single[1] === '≥' ? value < limit
      : single[1] === '<' ? value >= limit
      : value > limit;
  }
  if (reference.referenceLow !== null || reference.referenceHigh !== null) {
    return (reference.referenceLow !== null && value < reference.referenceLow) ||
      (reference.referenceHigh !== null && value > reference.referenceHigh);
  }
  return null;
}

function boundsOf(line) {
  const polygon = line && line.boundingRegions && line.boundingRegions[0] && line.boundingRegions[0].polygon;
  if (!Array.isArray(polygon) || polygon.length < 8) return null;
  const xs = [];
  const ys = [];
  for (let i = 0; i + 1 < polygon.length; i += 2) {
    xs.push(Number(polygon[i]));
    ys.push(Number(polygon[i + 1]));
  }
  if (!xs.every(Number.isFinite) || !ys.every(Number.isFinite)) return null;
  const left = Math.min(...xs), right = Math.max(...xs);
  const top = Math.min(...ys), bottom = Math.max(...ys);
  return {
    left, right, top, bottom,
    width: right - left,
    height: bottom - top,
    cx: (left + right) / 2,
    cy: (top + bottom) / 2
  };
}

function attachReference(reference, candidates) {
  const samePage = candidates.filter(candidate =>
    candidate.page === reference.page &&
    candidate.item.referenceRange === null &&
    !candidate.item.reference
  );
  if (!samePage.length) return;

  if (!reference.bounds) {
    const previous = samePage
      .filter(candidate => candidate.index < reference.index)
      .sort((a, b) => b.index - a.index)[0];
    if (previous) previous.item.reference = reference.value;
    return;
  }

  const ranked = samePage
    .filter(candidate => candidate.bounds && candidate.bounds.cy <= reference.bounds.cy)
    .map(candidate => {
      const a = candidate.bounds;
      const b = reference.bounds;
      const verticalGap = Math.max(0, b.top - a.bottom);
      const horizontalGap = b.left > a.right
        ? b.left - a.right
        : a.left > b.right ? a.left - b.right : 0;
      const maxVerticalGap = Math.max(a.height, b.height, 0.01) * 4 + 0.05;
      return {
        candidate,
        score: verticalGap * 4 + horizontalGap * 0.25,
        verticalGap,
        maxVerticalGap
      };
    })
    .filter(entry => entry.verticalGap <= entry.maxVerticalGap)
    .sort((a, b) => a.score - b.score);

  if (!ranked.length) return;

  // If two rows are geometrically indistinguishable, do not guess which result
  // owns the reference interval. A missing interval is safer than a false one.
  const ambiguityMargin = 0.01;
  if (ranked[1] && ranked[1].score - ranked[0].score <= ambiguityMargin) return;

  ranked[0].candidate.item.reference = reference.value;
}



function normalizedHeader(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('hu-HU').replace(/[^a-z0-9]+/g, ' ').trim();
}

function headerKind(value) {
  const text = normalizedHeader(value);
  if (/^(vizsgalat|vizsgalat neve|megnevezes|parameter|paramet?r|test name)$/.test(text)) return 'name';
  if (/^(eredmeny|result|ertek|mert ertek|value|meres|meresi eredmeny)$/.test(text)) return 'value';
  if (/^(mertekegyseg|egyseg|unit)$/.test(text)) return 'unit';
  const compact = text.replace(/\s+/g, '');
  if (/^(?:referencia(?:tartomany|ertek)?|ref(?:tartomany)?|reference(?:range)?|normaltartomany)$/.test(compact)) return 'reference';
  return null;
}

function tablePageNumber(table, fallback) {
  const region = table?.boundingRegions?.[0];
  return Number.isInteger(region?.pageNumber) ? region.pageNumber : fallback;
}

function extractTableCandidates(analyzeResult) {
  const output = [];
  const tables = Array.isArray(analyzeResult?.tables) ? analyzeResult.tables : [];

  for (const table of tables) {
    if (!Array.isArray(table.cells) || !table.cells.length) continue;
    const rows = new Map();
    for (const cell of table.cells) {
      if (!Number.isInteger(cell.rowIndex) || !Number.isInteger(cell.columnIndex)) continue;
      if (!rows.has(cell.rowIndex)) rows.set(cell.rowIndex, []);
      rows.get(cell.rowIndex).push(cell);
    }
    const orderedRows = [...rows.entries()].sort((a, b) => a[0] - b[0]);
    let columns = null;
    let pageNumber = tablePageNumber(table, null);

    // Locate column roles from the actual table header. Header cells may
    // occupy different rows (or span rows), so collect recognized labels
    // across the table rather than requiring them to share one row.
    const detected = {};
    for (const cell of table.cells) {
      const kind = headerKind(cell.content);
      if (kind && detected[kind] === undefined) detected[kind] = cell.columnIndex;
    }
    if (detected.name !== undefined && detected.value !== undefined) columns = detected;

    for (const [rowIndex, cells] of orderedRows) {
      const byColumn = cells.slice().sort((a, b) => a.columnIndex - b.columnIndex);
      const content = byColumn.map(cell => String(cell.content || '').trim());
      if (content.every(value => !value)) continue;

      const detectedKinds = content.map(headerKind);
      if (detectedKinds.includes('name') && detectedKinds.includes('value')) continue;
      if (content.some(value => /^(?:oldal|page|laborat[oó]riumi lelet|vizsgálati eredmények)$/i.test(value))) continue;

      let nameCell;
      let valueCell;
      let unitCell = null;
      let referenceCell = null;
      let mergedEgrCell = null;

      if (columns) {
        const get = index => byColumn.find(cell => cell.columnIndex <= index && cell.columnIndex + (Number(cell.columnSpan) || 1) > index);
        nameCell = get(columns.name);
        valueCell = get(columns.value);
        unitCell = columns.unit === undefined ? null : get(columns.unit);
        if (columns.reference !== undefined) {
          // Reference intervals can be split across adjacent OCR columns
          // (for example: "4.50" | "-" | "11.00"). Keep only numeric limits,
          // comparison operators and dash separators: status cells such as
          // "alacsony" must never become part of the reference expression.
          const referenceStart = columns.unit ?? columns.value;
          const referenceParts = byColumn
            .filter(cell => cell.columnIndex > referenceStart && cell.columnIndex <= columns.reference)
            .map(cell => String(cell.content || '').replace(/:unselected:/gi, ' ').replace(/\s+/g, ' ').trim())
            .filter(value =>
              /^(?:[<>≤≥]\s*)?-?\d{1,8}(?:[.,]\d{1,6})?$/.test(value) ||
              /^[-–—]+$/.test(value)
            );
          const combinedReference = referenceParts.join(' ').replace(/\s+/g, ' ').trim();
          const directReferenceCell = get(columns.reference);
          const directReference = String(directReferenceCell?.content || '').replace(/:unselected:/gi, ' ').replace(/\s+/g, ' ').trim();
          const combinedIsRange = combinedReference && parseReference(combinedReference);
          const directIsReference = directReference && (
            parseReference(directReference) ||
            /^-?\d{1,8}(?:[.,]\d{1,6})?$/.test(directReference)
          );
          referenceCell = combinedIsRange
            ? { content: combinedReference }
            : directIsReference
              ? directReferenceCell
              : (combinedReference ? { content: combinedReference } : directReferenceCell);
        }
      } else {
        // Headerless tables: identify a result cell by its numeric leading
        // token, while excluding reference expressions such as "< 5.0".
        const resultCandidates = byColumn.map((cell, index) => {
          const value = String(cell.content || '').trim();
          const parsedReference = parseReference(value);
          const match = value.match(/^([<>≤≥]?\s*-?\d{1,8}(?:[.,]\d{1,6})?)(?:\s+|$)(.*)$/);
          return { cell, index, match, parsedReference };
        }).filter(item => item.match && !item.parsedReference && item.index > 0);
        const chosen = resultCandidates.find(item => {
          const numeric = numberOf(item.match[1]);
          return numeric !== null;
        });
        if (!chosen) continue;
        valueCell = chosen.cell;
        nameCell = byColumn.slice(0, chosen.index).reverse()
          .find(cell => /[a-záéíóöőúüű]/i.test(String(cell.content || '')) &&
            !headerKind(cell.content) && !METADATA_LINE.test(String(cell.content || '').trim()));
        const after = byColumn.slice(chosen.index + 1);
        referenceCell = after.find(cell => parseReference(cell.content));
        unitCell = after.find(cell => cell !== referenceCell && String(cell.content || '').trim());
      }

      const egrCell = byColumn.find(cell => /^eGFR(?:-EPI)?\b/i.test(String(cell.content || '').trim()) && /\s[<>≤≥]?\s*-?\d/i.test(String(cell.content || '')));
      if (egrCell) {
        nameCell = egrCell;
        valueCell = egrCell;
        mergedEgrCell = String(egrCell.content || '').replace(/\s+/g, ' ').trim();
      }
      let name = normalizeParameterName(nameCell?.content || '');
      let value = String(valueCell?.content || '').replace(/\s+/g, ' ').trim();
      if (mergedEgrCell) {
        const egr = mergedEgrCell.match(/^eGFR(?:-EPI)?(?:\s+\([^)]*\))?\s+([<>≤≥]?\s*-?\d{1,8}(?:[.,]\d{1,6})?)$/i);
        if (egr) { name = 'eGFR-EPI'; value = egr[1].trim(); }
      }
      if (nameCell && valueCell && nameCell === valueCell) {
        const merged = name.match(/^(.*?)\s+([<>≤≥]?\s*-?\d{1,8}(?:[.,]\d{1,6})?)$/u);
        if (merged) { name = normalizeParameterName(merged[1]); value = merged[2].trim(); }
      }
      // Some OCR tables merge the eGFR label, parenthetical description, and result.
      // Keep the canonical analyte name and leave its unit in the dedicated unit cell.
      if (/^eGFR(?:-EPI)?(?:\s|\(|$)/i.test(name)) name = 'eGFR-EPI';
      if (name.length < 2 || value.length < 1 || !/[a-záéíóöőúüű]/i.test(name)) continue;
      if (METADATA_LINE.test(name) || headerKind(name) || isNonParameterName(name)) continue;

      let unit = String(unitCell?.content || '').trim();
      if (/kreatinin/i.test(name) && /^mol\s*\/\s*l$/i.test(unit)) unit = 'µmol/L';
      const reference = String(referenceCell?.content || '').trim();
      const page = pageNumber || tablePageNumber(
        { boundingRegions: valueCell?.boundingRegions || nameCell?.boundingRegions }, 1
      );
      const item = parseLabLine([name, value, unit].filter(Boolean).join(' '), page);
      if (item) {
        if (mergedEgrCell) {
          item.rawParameterName = name;
          item.rawValue = value;
          item.parsedNumericValue = numberOf(value);
          item.unit = unit || item.unit;
        }
        const scalarReference = reference.match(/^\d{1,8}(?:[.,]\d{1,6})?$/) ? { referenceRange: reference.replace(',', '.'), referenceLow: null, referenceHigh: null } : null;
        const structuredReference = reference ? (parseReference(reference) || scalarReference) : null;
        if (structuredReference) {
          item.referenceRange = structuredReference.referenceRange;
          item.referenceLow = structuredReference.referenceLow;
          item.referenceHigh = structuredReference.referenceHigh;
          item.isAbnormal = isOutsideReference(item.parsedNumericValue, structuredReference);
        }
        output.push(item);
      }
    }
  }
  return output;
}

function isEgrResult(item) {
  return /^eGFR(?:-EPI)?(?:\s|\(|$)/i.test(String(item.rawParameterName || '').trim());
}

function isDuplicateOfStructuredEgr(item, pageNumber, tableCandidates) {
  if (!isEgrResult(item)) return false;
  const value = numberOf(item.rawValue);
  if (value === null) return false;
  return tableCandidates.some(candidate =>
    candidate.sourcePageNumber === pageNumber &&
    isEgrResult(candidate) &&
    numberOf(candidate.rawValue) === value
  );
}

function extractLabCandidates(analyzeResult) {
  const tableItems = extractTableCandidates(analyzeResult);
  const candidates = tableItems.map(item => ({ item, page: item.sourcePageNumber, index: -1, bounds: null }));
  const references = [];
  const pages = Array.isArray(analyzeResult && analyzeResult.pages) ? analyzeResult.pages : [];

  for (const page of pages) {
    const lines = Array.isArray(page.lines) ? page.lines : [];
    let pendingParameterName = null;
    let pendingReferenceLabel = false;
    let skipMetadataBlock = false;

    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      const text = normalizeParameterName(line && line.content || '');
      if (!text || REPORT_FOOTER_LINE.test(text) || isNonParameterName(text) ||
          isVersionedTechnicalIdentifierFooter(text)) continue;
      const isParameterNameHeader = /^(?:vizsgálat(?:\s+neve)?|test name)$/i.test(text);
      if (isParameterNameHeader) {
        skipMetadataBlock = false;
        pendingParameterName = null;
        pendingReferenceLabel = false;
        continue;
      }
      if (/^(?:c[ií]m|lakc[ií]m|\(?telefon\)?(?:sz[aá]m)?)(?:\b|\s|$)/i.test(text)) {
        skipMetadataBlock = true;
        pendingParameterName = null;
        pendingReferenceLabel = false;
        continue;
      }
      if (skipMetadataBlock) continue;
      const bounds = boundsOf(line);

      const referenceLabel = text.match(/^referencia(?:[-\s]?tartomány|[-\s]?tartom(?:ány)?)?\s*[:：]?\s*(.*)$/i);
      if (referenceLabel) {
        const parsed = parseReference(referenceLabel[1]);
        if (parsed) references.push({ page: page.pageNumber, index, bounds, value: parsed });
        else pendingReferenceLabel = true;
        continue;
      }
      if (pendingReferenceLabel) {
        const parsed = parseReference(text);
        if (parsed) {
          references.push({ page: page.pageNumber, index, bounds, value: parsed });
          pendingReferenceLabel = false;
          continue;
        }
        pendingReferenceLabel = false;
      }

      const namedParameter = text.match(/^(?:vizsgálat(?: neve)?|test name)\s*[:：]\s*(.+)$/i);
      if (namedParameter) {
        pendingParameterName = normalizeParameterName(namedParameter[1]);
        if (isNonParameterName(pendingParameterName)) pendingParameterName = null;
        continue;
      }
      if (/^(?:vizsgálat(?: neve)?|test name)$/i.test(text)) {
        pendingParameterName = null;
        continue;
      }

      const resultLabel = text.match(/^(?:eredmény|eredmeny|result)\s*[:：]?\s*(.*)$/i);
      if (resultLabel) {
        if (pendingParameterName && resultLabel[1]) {
          const item = parseLabLine(pendingParameterName + ' ' + resultLabel[1], page.pageNumber);
          if (item && !isDuplicateOfStructuredEgr(item, page.pageNumber, tableItems)) candidates.push({ item, page: page.pageNumber, index, bounds });
        }
        pendingParameterName = null;
        continue;
      }

      if (FIELD_LABEL.test(text)) continue;
      const item = parseLabLine(normalizeParameterName(text), page.pageNumber);
      if (item) {
        if (!isDuplicateOfStructuredEgr(item, page.pageNumber, tableItems)) {
          candidates.push({ item, page: page.pageNumber, index, bounds });
        }
        pendingParameterName = null;
        continue;
      }

      if (text.length <= 100 && /[a-záéíóöőúüű]/i.test(text) &&
          !/\d/.test(text) && !/:/.test(text) && !METADATA_LINE.test(text)) {
        pendingParameterName = normalizeParameterName(text);
      } else {
        pendingParameterName = null;
      }
    }
  }

  for (const reference of references) attachReference(reference, candidates);

  for (const candidate of candidates) {
    const ref = candidate.item.reference;
    if (!ref) continue;
    candidate.item.referenceRange = ref.referenceRange;
    candidate.item.referenceLow = ref.referenceLow;
    candidate.item.referenceHigh = ref.referenceHigh;
    candidate.item.isAbnormal = isOutsideReference(candidate.item.parsedNumericValue, ref);
    delete candidate.item.reference;
  }

  const seen = new Set();
  return candidates.map(x => x.item).filter(item => {
    const name = normalizeParameterName(item.rawParameterName);
    // Apply the same metadata/header guard to both table- and line-derived
    // candidates. OCR can expose the same row through more than one route.
    if (!name || headerKind(name) || FIELD_LABEL.test(name) ||
        METADATA_LINE.test(name) || isNonParameterName(name)) return false;
    const key = [item.sourcePageNumber, name.toLocaleLowerCase('hu-HU'), item.rawValue, item.unit].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 500);
}

module.exports = { extractLabCandidates, parseReference, extractSampleDate, parseSampleDateText };
