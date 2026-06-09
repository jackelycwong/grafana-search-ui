'use strict';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;

function detectType(values) {
  let nNumber = 0;
  let nDate = 0;
  let nTotal = 0;
  for (const v of values) {
    if (v == null || v === '') continue;
    nTotal++;
    if (typeof v === 'number' || (/^-?\d+(\.\d+)?$/.test(String(v)))) nNumber++;
    else if (typeof v === 'string' && ISO_DATE_RE.test(v)) nDate++;
  }
  if (!nTotal) return 'unknown';
  if (nDate / nTotal > 0.8) return 'datetime';
  if (nNumber / nTotal > 0.8) return 'number';
  return 'string';
}

function parseContext(row) {
  if (row.context && typeof row.context === 'object') return row.context;
  const src = row.context_str || row.context;
  if (!src || typeof src !== 'string') return {};
  try { return JSON.parse(src); } catch (_) { return {}; }
}

const TOP_FIELDS_TO_INCLUDE = [
  'datetime', 'timestamp', 'time',
  'level_name', 'level', 'error_code',
  'namespace', 'package_name', 'package_version',
  'category', 'title', 'message',
];

const FIELDS_TO_EXCLUDE = ['_row_id', 'context_str', 'context', 'extra', 'msg'];

function introspectFields(rows, options = {}) {
  const maxSamples = options.maxSamples || 10;
  const maxDistinct = options.maxDistinct || 50;
  const fieldStats = new Map();

  function record(name, value) {
    let s = fieldStats.get(name);
    if (!s) {
      s = { name, count: 0, nullCount: 0, distinct: new Set(), distinctOverflow: false, valuesForType: [] };
      fieldStats.set(name, s);
    }
    if (value == null || value === '') {
      s.nullCount++;
      return;
    }
    s.count++;
    if (s.distinct.size < maxDistinct) s.distinct.add(value);
    else s.distinctOverflow = true;
    if (s.valuesForType.length < 50) s.valuesForType.push(value);
  }

  for (const row of rows) {
    for (const k of Object.keys(row)) {
      if (FIELDS_TO_EXCLUDE.includes(k)) continue;
      if (k.startsWith('_')) continue;
      if (typeof row[k] === 'object' && row[k] !== null) continue;
      record(k, row[k]);
    }
    const ctx = parseContext(row);
    for (const k of Object.keys(ctx)) {
      if (typeof ctx[k] === 'object' && ctx[k] !== null) continue;
      record(`context.${k}`, ctx[k]);
    }
  }

  const total = rows.length;
  const fields = [];
  for (const s of fieldStats.values()) {
    const samples = Array.from(s.distinct).slice(0, maxSamples).map((v) => (typeof v === 'string' ? v.slice(0, 200) : v));
    fields.push({
      name: s.name,
      type: detectType(s.valuesForType),
      cardinality: s.distinctOverflow ? `${maxDistinct}+` : s.distinct.size,
      null_count: s.nullCount,
      present_count: s.count,
      coverage: total > 0 ? Math.round((s.count / total) * 1000) / 10 : 0,
      sample_values: samples,
    });
  }

  fields.sort((a, b) => {
    const aTop = TOP_FIELDS_TO_INCLUDE.indexOf(a.name);
    const bTop = TOP_FIELDS_TO_INCLUDE.indexOf(b.name);
    if (aTop !== -1 && bTop !== -1) return aTop - bTop;
    if (aTop !== -1) return -1;
    if (bTop !== -1) return 1;
    const aCtx = a.name.startsWith('context.') ? 1 : 0;
    const bCtx = b.name.startsWith('context.') ? 1 : 0;
    if (aCtx !== bCtx) return aCtx - bCtx;
    return a.name.localeCompare(b.name);
  });

  return { fields, sampled_rows: total };
}

module.exports = { introspectFields, parseContext };
