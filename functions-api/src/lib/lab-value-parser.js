'use strict';

const NUMBER_RE = /[<>≤≥]?\s*-?\d{1,8}(?:[.,]\d{1,6})?/;
const RANGE_RE = /(-?\d{1,8}(?:[.,]\d{1,6})?)\s*(?:-|–|—|\bto\b)\s*(-?\d{1,8}(?:[.,]\d{1,6})?)/i;
const LIMIT_RE = /(?:([<>≤≥])\s*(-?\d{1,8}(?:[.,]\d{1,6})?)|(-?\d{1,8}(?:[.,]\d{1,6})?)\s*([<>≤≥]))/;


function isNonParameterName(value) {
  const raw = String(value || '').replace(/\s+/g, ' ').trim();
  if (!raw) return true;
  // OCR may retain an opening bracket or punctuation before address/contact fields.
  const cleaned = raw.replace(/^[\s([{"'.,;:]+/, '').trim();
  const normalized = cleaned.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('hu-HU');
  return (
    /^\+?\d[\d ()./-]{6,}$/.test(raw) ||
    /^\(?\s*\d{4}\s+.*\b(?:utca|u\.?|ut|ter|t\.?|krt\.?|korut|koz)\b/.test(normalized) ||
    /^(?:cim|lakcim|telefon(?:szam)?|tel(?:ephone)?|phone|fax)(?:\b|\s|$)/.test(normalized) ||
    /^budapest\b.*\b(?:utca|u\.?|ut|ter|krt\.?|korut|koz)\b/.test(normalized) ||
    /^\(?\s*\d{4}\s+budapest\b/.test(normalized) ||
    /^(?:szul|szuletesi|szuletett)(?:\b|\s|$)/.test(normalized) ||
    /^(?:19|20)\d{2}[./-]\d{1,2}(?:[./-]\d{1,2})?\.?$/.test(normalized) ||
    /^(?:generalas idopontja|letrehozas datuma|kiadas idopontja|generalas datuma|letrehozas idopontja|kiadas datuma)\b/.test(normalized) ||
    /^\(?\s*nngyk\b/i.test(cleaned) ||
    /^\d{6,}:[a-z]\d{1,4}$/i.test(cleaned) ||
    /^\d{6,}[:_ -][a-z0-9][a-z0-9:_ -]{8,}$/i.test(cleaned) ||
    /^\d{6,}[:_-][a-z]\d{1,5}(?:[_-][a-z0-9]+){1,}$/i.test(cleaned) ||
    /^\d{6,}[_-][a-z0-9_-]{8,}$/i.test(cleaned)
  );
}
function toNumber(value) {
  if (typeof value !== 'string') return null;
  if (/[<>≤≥]/.test(value)) return null;
  const normalized = value.replace(/\s/g, '').replace(',', '.');
  if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) return null;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

function parseLabLine(line, pageNumber) {
  const text = String(line || '').replace(/\s+/g, ' ').trim();
  if (text.length < 5 || text.length > 300) return null;

  const match = text.match(/^(.{2,100}?)\s+([<>≤≥]?\s*-?\d{1,8}(?:[.,]\d{1,6})?)(.*)$/u);
  if (!match) return null;

  const rawParameterName = match[1].trim().replace(/[|:;,.\s]+$/, '');
  const rawValue = match[2].trim();
  let tail = match[3].trim();
  if (rawParameterName.length < 2 || !/[a-záéíóöőúüű]/i.test(rawParameterName) || isNonParameterName(rawParameterName)) return null;
  if (/^(?:oldal|page|dátum|date|azonosító|taj|születési)/i.test(rawParameterName) ||
      /\b(?:mintavétel|dátum|date|azonosító|taj|születési|laboratórium|leletszám)\b/i.test(rawParameterName)) return null;

  let referenceLow = null;
  let referenceHigh = null;
  let referenceRange = null;
  let referenceLimit = null;
  const limitMatch = tail.match(LIMIT_RE);
  if (limitMatch) {
    const isSuffix = Boolean(limitMatch[4]);
    const rawOperator = limitMatch[1] || limitMatch[4];
    const rawLimit = limitMatch[2] || limitMatch[3];
    const limit = toNumber(rawLimit);
    if (limit !== null) {
      const inverseOperator = { '<': '>', '>': '<', '≤': '≥', '≥': '≤' };
      referenceLimit = isSuffix ? inverseOperator[rawOperator] : rawOperator;
      referenceRange = referenceLimit + rawLimit.replace(',', '.');
      if (referenceLimit === '<' || referenceLimit === '≤') referenceHigh = limit;
      else referenceLow = limit;
      tail = tail.replace(limitMatch[0], ' ').trim();
    }
  } else {
    // Check a complete interval before open-ended bounds. Otherwise a full
    // interval such as "3,9 - 6,1" can be mistaken for the open upper form
    // "- 6,1", leaving "3,9" attached to the unit.
    const rangeMatch = tail.match(RANGE_RE);
    if (rangeMatch) {
      const low = toNumber(rangeMatch[1]);
      const high = toNumber(rangeMatch[2]);
      if (low !== null && high !== null && low <= high) {
        referenceLow = low;
        referenceHigh = high;
        referenceRange = rangeMatch[0].trim().replace(/\s*(?:-|–|—|\bto\b)\s*/i, '–');
        tail = tail.replace(rangeMatch[0], ' ').trim();
      }
    }

    if (!referenceRange) {
      const openLower = tail.match(/(?:^|\s)(-?\d{1,8}(?:[.,]\d{1,6})?)\s*(?:-|–|—)\s*$/);
      const openUpper = tail.match(/(?:^|\s)(?:-|–|—)\s*(-?\d{1,8}(?:[.,]\d{1,6})?)\s*$/);
      if (openLower) {
        referenceLow = toNumber(openLower[1]);
        if (referenceLow !== null) {
          referenceRange = openLower[1].replace(',', '.') + ' –';
          tail = tail.replace(openLower[0], ' ').trim();
        }
      } else if (openUpper) {
        referenceHigh = toNumber(openUpper[1]);
        if (referenceHigh !== null) {
          referenceRange = '– ' + openUpper[1].replace(',', '.');
          tail = tail.replace(openUpper[0], ' ').trim();
        }
      }
    }
  }

  let unit = tail
    .replace(/(?:^|\s)\*(?=\s|$)/g, ' ')
    .replace(/(?:^|\s)(?:H|L|HIGH|LOW|magas|alacsony|emelkedett|csökkent)(?=\s|$)/gi, ' ')
    .replace(/[()\[\],;:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50) || null;

  // Keep eGFR units consistent across laboratories (with or without 1.73 m²).
  if (/^eGFR\b/i.test(rawParameterName) && /^ml\s*\/\s*min\b/i.test(unit || '')) {
    unit = 'ml/min';
  }

  // OCR can mistake the micro sign (µ) for "p" in serum iron units.
  // Restrict this correction to serum iron so genuine pmol/L units elsewhere remain intact.
  const normalizedParameterName = rawParameterName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('hu-HU');
  if (/^(?:szérum\s+)?vas$/.test(normalizedParameterName) && /^pmol\s*\/\s*l$/i.test(unit || '')) {
    unit = 'µmol/L';
  }

  const parsedNumericValue = toNumber(rawValue);
  let isAbnormal = null;
  if (parsedNumericValue !== null && referenceLimit) {
    isAbnormal = referenceLimit === '<' ? parsedNumericValue >= referenceHigh
      : referenceLimit === '≤' ? parsedNumericValue > referenceHigh
      : referenceLimit === '>' ? parsedNumericValue <= referenceLow
      : parsedNumericValue < referenceLow;
  } else if (parsedNumericValue !== null && (referenceLow !== null || referenceHigh !== null)) {
    isAbnormal = (referenceLow !== null && parsedNumericValue < referenceLow) ||
      (referenceHigh !== null && parsedNumericValue > referenceHigh);
  } else if (/(?:^|\s)(?:H|HIGH|magas|emelkedett)(?=\s|$)/i.test(text)) {
    isAbnormal = true;
  } else if (/(?:^|\s)(?:L|LOW|alacsony|csökkent)(?=\s|$)/i.test(text)) {
    isAbnormal = true;
  }

  return {
    sourcePageNumber: Number.isInteger(pageNumber) ? pageNumber : null,
    rawParameterName: rawParameterName.slice(0, 200),
    rawValue: rawValue.slice(0, 200),
    parsedNumericValue,
    unit,
    referenceRange,
    referenceLow,
    referenceHigh,
    isAbnormal
  };
}

function parseStandaloneReference(line) {
  const text = String(line || '').replace(/\s+/g, ' ').trim();
  const match = text.match(/^referencia(?:-tartomány)?\s*[:：]?\s*(.+)$/i);
  if (!match) return null;

  const value = match[1].trim();
  const compound = value.match(/([<>≤≥])\s*(-?\d{1,8}(?:[.,]\d{1,6})?)\s*(?:és|and)\s*([<>≤≥])\s*(-?\d{1,8}(?:[.,]\d{1,6})?)/i);
  if (compound) {
    const first = toNumber(compound[2]);
    const second = toNumber(compound[4]);
    if (first === null || second === null) return null;
    const bounds = [
      { operator: compound[1], value: first },
      { operator: compound[3], value: second }
    ];
    const lower = bounds.find(bound => bound.operator === '>' || bound.operator === '≥');
    const upper = bounds.find(bound => bound.operator === '<' || bound.operator === '≤');
    if (!lower || !upper || lower.value > upper.value) return null;
    return {
      referenceRange: value.replace(/\s+/g, ' '),
      referenceLow: lower.value,
      referenceHigh: upper.value
    };
  }

  const limit = value.match(/^([<>≤≥])\s*(-?\d{1,8}(?:[.,]\d{1,6})?)/);
  if (limit) {
    const number = toNumber(limit[2]);
    if (number === null) return null;
    return {
      referenceRange: limit[1] + limit[2].replace(',', '.'),
      referenceLow: limit[1] === '>' || limit[1] === '≥' ? number : null,
      referenceHigh: limit[1] === '<' || limit[1] === '≤' ? number : null
    };
  }

  const range = value.match(RANGE_RE);
  if (range) {
    const low = toNumber(range[1]);
    const high = toNumber(range[2]);
    if (low === null || high === null || low > high) return null;
    return {
      referenceRange: range[0].trim().replace(/\s*(?:-|–|—|\bto\b)\s*/i, '–'),
      referenceLow: low,
      referenceHigh: high
    };
  }
  return null;
}

function updateAbnormality(candidate) {
  if (candidate.parsedNumericValue === null) return;
  if (candidate.referenceLow !== null && candidate.referenceHigh !== null) {
    candidate.isAbnormal = candidate.parsedNumericValue < candidate.referenceLow ||
      candidate.parsedNumericValue > candidate.referenceHigh;
  } else if (candidate.referenceHigh !== null) {
    candidate.isAbnormal = candidate.referenceRange.startsWith('<')
      ? candidate.parsedNumericValue >= candidate.referenceHigh
      : candidate.parsedNumericValue > candidate.referenceHigh;
  } else if (candidate.referenceLow !== null) {
    candidate.isAbnormal = candidate.referenceRange.startsWith('>')
      ? candidate.parsedNumericValue <= candidate.referenceLow
      : candidate.parsedNumericValue < candidate.referenceLow;
  }
}

function extractLabCandidates(analyzeResult) {
  const candidates = [];
  const pages = Array.isArray(analyzeResult?.pages) ? analyzeResult.pages : [];

  for (const page of pages) {
    const lines = Array.isArray(page.lines) ? page.lines : [];
    for (const line of lines) {
      const reference = parseStandaloneReference(line.content);
      if (reference) {
        const previous = candidates[candidates.length - 1];
        if (previous && previous.sourcePageNumber === page.pageNumber) {
          previous.referenceRange = reference.referenceRange;
          previous.referenceLow = reference.referenceLow;
          previous.referenceHigh = reference.referenceHigh;
          updateAbnormality(previous);
        }
        continue;
      }
      const candidate = parseLabLine(line.content, page.pageNumber);
      if (candidate) candidates.push(candidate);
    }
  }

  const seen = new Set();
  return candidates.filter(candidate => {
    const key = [
      candidate.sourcePageNumber,
      candidate.rawParameterName.toLocaleLowerCase('hu-HU'),
      candidate.rawValue,
      candidate.unit
    ].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 500);
}

module.exports = { extractLabCandidates, parseLabLine, toNumber, isNonParameterName };
