'use strict';

const { parseContext } = require('./schema-introspect.js');

function getField(row, fieldPath, ctx) {
  if (!fieldPath) return null;
  if (fieldPath.startsWith('context.')) {
    const key = fieldPath.slice('context.'.length);
    return ctx ? ctx[key] : null;
  }
  return row[fieldPath];
}

function groupRowsBy(rows, groupByFields, options = {}) {
  const limitGroups = options.limitGroups || 50;
  const groups = new Map();
  for (const row of rows) {
    const ctx = parseContext(row);
    const keyValues = groupByFields.map((f) => {
      const v = getField(row, f, ctx);
      return v == null || v === '' ? '(empty)' : String(v);
    });
    const compositeKey = keyValues.join('');
    let g = groups.get(compositeKey);
    if (!g) {
      const keysObj = {};
      groupByFields.forEach((f, i) => { keysObj[f] = keyValues[i]; });
      g = { keys: keysObj, count: 0 };
      groups.set(compositeKey, g);
    }
    g.count++;
  }
  const total = rows.length;
  const sorted = Array.from(groups.values()).sort((a, b) => b.count - a.count);
  const truncated = sorted.length > limitGroups;
  const topGroups = sorted.slice(0, limitGroups).map((g) => ({
    keys: g.keys,
    count: g.count,
    percent: total > 0 ? Math.round((g.count / total) * 1000) / 10 : 0,
  }));
  return {
    groups: topGroups,
    total_rows: total,
    total_groups: sorted.length,
    truncated,
  };
}

module.exports = { groupRowsBy };
