'use strict';

const UUID_RE = /[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/gi;
const HEX_RE = /[a-f0-9]{16,}/gi;
const ISO_DATE_RE = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g;
const QUOTED_RE = /"[^"]+"|'[^']+'/g;
const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const IP_RE = /(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?/g;
const PATH_RE = /(?:^|\s)\/[\w\-./]+/g;
const NUM_RE = /\d{2,}/g;

function normalizeMessage(msg) {
  if (!msg) return '';
  let s = String(msg);
  s = s.replace(ISO_DATE_RE, '<DATE>');
  s = s.replace(EMAIL_RE, '<EMAIL>');
  s = s.replace(IP_RE, '<IP>');
  s = s.replace(UUID_RE, '<UUID>');
  s = s.replace(HEX_RE, '<HEX>');
  s = s.replace(QUOTED_RE, '<STR>');
  s = s.replace(PATH_RE, (m) => (m.trimStart().length > 6 ? (m.startsWith(' ') ? ' <PATH>' : '<PATH>') : m));
  s = s.replace(NUM_RE, '<N>');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

function detectPatterns(rows, options = {}) {
  const maxSamples = options.maxSamples || 3;
  const groups = new Map();
  for (const row of rows) {
    const msg = row.message || row.msg || '';
    const template = normalizeMessage(msg);
    if (!template) continue;
    let g = groups.get(template);
    if (!g) {
      g = { template, count: 0, sample_row_ids: [], sample_messages: [] };
      groups.set(template, g);
    }
    g.count++;
    if (g.sample_row_ids.length < maxSamples) {
      if (row._row_id) g.sample_row_ids.push(row._row_id);
      g.sample_messages.push(String(msg).slice(0, 200));
    }
  }
  const total = rows.length;
  const patterns = Array.from(groups.values())
    .sort((a, b) => b.count - a.count)
    .map((p) => ({
      template: p.template,
      count: p.count,
      percent: total > 0 ? Math.round((p.count / total) * 1000) / 10 : 0,
      sample_row_ids: p.sample_row_ids,
      sample_message: p.sample_messages[0] || '',
    }));
  return {
    patterns,
    total_rows: total,
    total_patterns: patterns.length,
  };
}

module.exports = { detectPatterns, normalizeMessage };
