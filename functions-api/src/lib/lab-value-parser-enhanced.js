'use strict';

const { parseLabLine } = require('./lab-value-parser');

const NUMBER = '-?\\d{1,8}(?:[.,]\\d{1,6})?';
const FIELD_LABEL = /^(?:vizsgálat(?: neve)?|eredmény|eredmeny|mértékegység|mertekegyseg|referencia(?:-tartomány|-tartom(?:ány)?)?|egység|unit|result|test name)$/i;
const METADATA_LINE = /^(?:oldal|page|dátum|date|azonosító|taj|születési|lelet|laboratórium|vizsgálati eredmények)\b/i;
const REPORT_FOOTER_LINE = /^(?:budapest|[\p{L}][\p{L} .'-]{1,60}),?\s+\d{4}\.\s*\d{1,2}\.\s*\d{1,2}\.?$/iu;

function normalizeParameterName(value) {
  return String(value || '').replace(/^\s*[-–—•]\s*/, '').replace(/\s+/g, ' ').trim();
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
  const range = text.match(new RegExp('(' + NUMBER + ')\\s*(?:-|–|—|\\bto\\b)\\s*(' + NUMBER + ')', 'i'));
  if (range) {
    const low = numberOf(range[1]);
    const high = numberOf(range[2]);
    if (low === null || high === null || low > high) return null;
    return { referenceRange: range[0].replace(/\s*(?:-|–|—|\bto\b)\s*/i, '–'), referenceLow: low, referenceHigh: high };
  }
  const scalar = text.match(new RegExp('^(' + NUMBER + ')$'));
  if (scalar) return { referenceRange: scalar[1].replace(',', '.'), referenceLow: null, referenceHigh: null };
  return null;
}

function isOutsideReference(value, reference) {
  if (value === null || value === undefined) return null;
  const text = String(reference.referenceRange || '').trim();
  const compound = text.match(new RegExp('([<>≤≥])\s*(' + NUMBER + ')\s*(?:és|and)\s*([<>≤≥])\s*(' + NUMBER + ')', 'i'));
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
  if (reference.referenceLow !== null && reference.referenceHigh !== null) {
    return value < reference.referenceLow || value > reference.referenceHigh;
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
  if (/^(eredmeny|result|ertek|value|meres|meresi eredmeny)$/.test(text)) return 'value';
  if (/^(mertekegyseg|egyseg|unit)$/.test(text)) return 'unit';
  if (/^(referencia|referencia tartomany|referencia ertek|ref tartomany|reference|reference range|normal tartomany)$/.test(text)) return 'reference';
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

      if (columns) {
        const get = index => byColumn.find(cell => cell.columnIndex <= index && cell.columnIndex + (Number(cell.columnSpan) || 1) > index);
        nameCell = get(columns.name);
        valueCell = get(columns.value);
        unitCell = columns.unit === undefined ? null : get(columns.unit);
        referenceCell = columns.reference === undefined ? null : get(columns.reference);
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

      let name = normalizeParameterName(nameCell?.content || '');
      let value = String(valueCell?.content || '').replace(/\s+/g, ' ').trim();
      if (nameCell && valueCell && nameCell === valueCell) {
        const merged = name.match(/^(.*?)\s+([<>≤≥]?\s*-?\d{1,8}(?:[.,]\d{1,6})?)$/u);
        if (merged) { name = normalizeParameterName(merged[1]); value = merged[2].trim(); }
      }
      // Some OCR tables merge the eGFR label, parenthetical description, and result.
      // Keep the canonical analyte name and leave its unit in the dedicated unit cell.
      if (/^eGFR(?:-EPI)?(?:\s|\(|$)/i.test(name)) name = 'eGFR-EPI';
      if (name.length < 2 || value.length < 1 || !/[a-záéíóöőúüű]/i.test(name)) continue;
      if (METADATA_LINE.test(name) || headerKind(name)) continue;

      let unit = String(unitCell?.content || '').trim();
      if (/kreatinin/i.test(name) && /^mol\s*\/\s*l$/i.test(unit)) unit = 'µmol/L';
      const reference = String(referenceCell?.content || '').trim();
      const page = pageNumber || tablePageNumber(
        { boundingRegions: valueCell?.boundingRegions || nameCell?.boundingRegions }, 1
      );
      const item = parseLabLine([name, value, unit].filter(Boolean).join(' '), page);
      if (item) {
        const structuredReference = reference ? parseReference(reference) : null;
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

function extractLabCandidates(analyzeResult) {
  const candidates = extractTableCandidates(analyzeResult).map(item => ({ item, page: item.sourcePageNumber, index: -1, bounds: null }));
  const references = [];
  const pages = Array.isArray(analyzeResult && analyzeResult.pages) ? analyzeResult.pages : [];

  for (const page of pages) {
    const lines = Array.isArray(page.lines) ? page.lines : [];
    let pendingParameterName = null;
    let pendingReferenceLabel = false;

    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      const text = String(line && line.content || '').replace(/\s+/g, ' ').trim();
      if (!text || REPORT_FOOTER_LINE.test(text)) continue;
      const bounds = boundsOf(line);

      const referenceLabel = text.match(/^referencia(?:-tartomány|-tartom(?:ány)?)?\s*[:：]?\s*(.*)$/i);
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
          if (item) candidates.push({ item, page: page.pageNumber, index, bounds });
        }
        pendingParameterName = null;
        continue;
      }

      if (FIELD_LABEL.test(text)) continue;
      const item = parseLabLine(normalizeParameterName(text), page.pageNumber);
      if (item) {
        candidates.push({ item, page: page.pageNumber, index, bounds });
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
    const key = [item.sourcePageNumber, item.rawParameterName.toLocaleLowerCase('hu-HU'), item.rawValue, item.unit].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 500);
}

module.exports = { extractLabCandidates, parseReference };
));
    return scalar ? { referenceRange: scalar[1].replace(',', '.'), referenceLow: null, referenceHigh: null } : null;
  }
  const low = numberOf(range[1]);
  const high = numberOf(range[2]);
  if (low === null || high === null || low > high) return null;
  return { referenceRange: range[0].replace(/\s*(?:-|–|—|\bto\b)\s*/i, '–'), referenceLow: low, referenceHigh: high };
}

function isOutsideReference(value, reference) {
  if (value === null || value === undefined) return null;
  const text = String(reference.referenceRange || '').trim();
  const compound = text.match(new RegExp('([<>≤≥])\s*(' + NUMBER + ')\s*(?:és|and)\s*([<>≤≥])\s*(' + NUMBER + ')', 'i'));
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
  if (reference.referenceLow !== null && reference.referenceHigh !== null) {
    return value < reference.referenceLow || value > reference.referenceHigh;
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
  if (/^(eredmeny|result|ertek|value|meres|meresi eredmeny)$/.test(text)) return 'value';
  if (/^(mertekegyseg|egyseg|unit)$/.test(text)) return 'unit';
  if (/^(referencia|referencia tartomany|referencia ertek|ref tartomany|reference|reference range|normal tartomany)$/.test(text)) return 'reference';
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

      if (columns) {
        const get = index => byColumn.find(cell => cell.columnIndex <= index && cell.columnIndex + (Number(cell.columnSpan) || 1) > index);
        nameCell = get(columns.name);
        valueCell = get(columns.value);
        unitCell = columns.unit === undefined ? null : get(columns.unit);
        referenceCell = columns.reference === undefined ? null : get(columns.reference);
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

      let name = normalizeParameterName(nameCell?.content || '');
      let value = String(valueCell?.content || '').replace(/\s+/g, ' ').trim();
      if (nameCell && valueCell && nameCell === valueCell) {
        const merged = name.match(/^(.*?)\s+([<>≤≥]?\s*-?\d{1,8}(?:[.,]\d{1,6})?)$/u);
        if (merged) { name = normalizeParameterName(merged[1]); value = merged[2].trim(); }
      }
      // Some OCR tables merge the eGFR label, parenthetical description, and result.
      // Keep the canonical analyte name and leave its unit in the dedicated unit cell.
      if (/^eGFR(?:-EPI)?(?:\s|\(|$)/i.test(name)) name = 'eGFR-EPI';
      if (name.length < 2 || value.length < 1 || !/[a-záéíóöőúüű]/i.test(name)) continue;
      if (METADATA_LINE.test(name) || headerKind(name)) continue;

      let unit = String(unitCell?.content || '').trim();
      if (/kreatinin/i.test(name) && /^mol\s*\/\s*l$/i.test(unit)) unit = 'µmol/L';
      const reference = String(referenceCell?.content || '').trim();
      const page = pageNumber || tablePageNumber(
        { boundingRegions: valueCell?.boundingRegions || nameCell?.boundingRegions }, 1
      );
      const item = parseLabLine([name, value, unit].filter(Boolean).join(' '), page);
      if (item) {
        const structuredReference = reference ? parseReference(reference) : null;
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

function extractLabCandidates(analyzeResult) {
  const candidates = extractTableCandidates(analyzeResult).map(item => ({ item, page: item.sourcePageNumber, index: -1, bounds: null }));
  const references = [];
  const pages = Array.isArray(analyzeResult && analyzeResult.pages) ? analyzeResult.pages : [];

  for (const page of pages) {
    const lines = Array.isArray(page.lines) ? page.lines : [];
    let pendingParameterName = null;
    let pendingReferenceLabel = false;

    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      const text = String(line && line.content || '').replace(/\s+/g, ' ').trim();
      if (!text || REPORT_FOOTER_LINE.test(text)) continue;
      const bounds = boundsOf(line);

      const referenceLabel = text.match(/^referencia(?:-tartomány|-tartom(?:ány)?)?\s*[:：]?\s*(.*)$/i);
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
          if (item) candidates.push({ item, page: page.pageNumber, index, bounds });
        }
        pendingParameterName = null;
        continue;
      }

      if (FIELD_LABEL.test(text)) continue;
      const item = parseLabLine(normalizeParameterName(text), page.pageNumber);
      if (item) {
        candidates.push({ item, page: page.pageNumber, index, bounds });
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
    const key = [item.sourcePageNumber, item.rawParameterName.toLocaleLowerCase('hu-HU'), item.rawValue, item.unit].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 500);
}

module.exports = { extractLabCandidates, parseReference };
