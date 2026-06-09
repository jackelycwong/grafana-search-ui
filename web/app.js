'use strict';

const els = {
  loginPanel: document.getElementById('login-panel'),
  loginForm: document.getElementById('login-form'),
  loginUrl: document.getElementById('login-url'),
  loginUser: document.getElementById('login-user'),
  loginPassword: document.getElementById('login-password'),
  loginBtn: document.getElementById('login-btn'),
  loginMsg: document.getElementById('login-msg'),
  queryPanel: document.getElementById('query-panel'),
  queryForm: document.getElementById('query-form'),
  timeTrigger: document.getElementById('time-trigger'),
  timeDisplay: document.getElementById('time-display'),
  timePanel: document.getElementById('time-panel'),
  timeFrom: document.getElementById('time-from'),
  timeFromCal: document.getElementById('time-from-cal'),
  timeTo: document.getElementById('time-to'),
  timeToCal: document.getElementById('time-to-cal'),
  timeApply: document.getElementById('time-apply'),
  timeQuickList: document.getElementById('time-quick-list'),
  timeRecent: document.getElementById('time-recent'),
  qProject: document.getElementById('q-project'),
  qNamespace: document.getElementById('q-namespace'),
  qPackage: document.getElementById('q-package'),
  qLevel: document.getElementById('q-level'),
  qCategory: document.getElementById('q-category'),
  qStatus: document.getElementById('q-status'),
  qMessage: document.getElementById('q-message'),
  qContext: document.getElementById('q-context'),
  qSource: document.getElementById('q-source'),
  qLimit: document.getElementById('q-limit'),
  queryBtn: document.getElementById('query-btn'),
  queryMsg: document.getElementById('query-msg'),
  queryProgress: document.getElementById('query-progress'),
  userMenu: document.getElementById('user-menu'),
  userAvatar: document.getElementById('user-avatar'),
  userDropdown: document.getElementById('user-dropdown'),
  userHostname: document.getElementById('user-hostname'),
  userLogout: document.getElementById('user-logout'),
  resultsPanel: document.getElementById('results-panel'),
  resultsMeta: document.getElementById('results-meta'),
  resultsList: document.getElementById('results-list'),
  excludeBar: document.getElementById('exclude-bar'),
  excludeChipList: document.getElementById('exclude-chip-list'),
  excludeClear: document.getElementById('exclude-clear'),
  historyBar: document.getElementById('history-bar'),
  historyList: document.getElementById('history-list'),
  historyClear: document.getElementById('history-clear'),
  fieldsPanel: document.getElementById('fields-panel'),
  fieldsList: document.getElementById('fields-list'),
  fieldsSearch: document.getElementById('fields-search'),
  fieldsReset: document.getElementById('fields-reset'),
  fieldsCollapse: document.getElementById('fields-collapse'),
  saveHistoryBtn: document.getElementById('save-history-btn'),
  patternsToggle: document.getElementById('patterns-toggle'),
  patternsPanel: document.getElementById('patterns-panel'),
  traceWindow: document.getElementById('trace-window'),
};

const TRACE_WINDOW_KEY = 'lst:trace-window-seconds';
function getTraceWindowSeconds() {
  try {
    const v = Number(sessionStorage.getItem(TRACE_WINDOW_KEY));
    if ([60, 120, 180, 300].includes(v)) return v;
  } catch (_) {}
  return 120;
}
function setTraceWindowSeconds(v) {
  try { sessionStorage.setItem(TRACE_WINDOW_KEY, String(v)); } catch (_) {}
}

const PATTERN_REGEXPS = [
  { re: /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g, ph: '<DATE>' },
  { re: /[\w.+-]+@[\w-]+\.[\w.-]+/g, ph: '<EMAIL>' },
  { re: /(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?/g, ph: '<IP>' },
  { re: /[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/gi, ph: '<UUID>' },
  { re: /[a-f0-9]{16,}/gi, ph: '<HEX>' },
  { re: /"[^"]+"|'[^']+'/g, ph: '<STR>' },
  { re: /(?:^|\s)\/[\w\-./]+/g, ph: '<PATH>', preserveLeading: true },
  { re: /\d{2,}/g, ph: '<N>' },
];

function normalizeMessageClient(msg) {
  if (!msg) return '';
  let s = String(msg);
  for (const { re, ph, preserveLeading } of PATTERN_REGEXPS) {
    if (preserveLeading) {
      s = s.replace(re, (m) => (m.startsWith(' ') ? ' ' + ph : ph));
    } else {
      s = s.replace(re, ph);
    }
  }
  return s.replace(/\s+/g, ' ').trim();
}

function detectPatternsClient(rows) {
  const groups = new Map();
  for (const row of rows) {
    const msg = row.message || row.msg || '';
    const template = normalizeMessageClient(msg);
    if (!template) continue;
    let g = groups.get(template);
    if (!g) { g = { template, count: 0, sample: msg }; groups.set(template, g); }
    g.count++;
  }
  const total = rows.length;
  return Array.from(groups.values())
    .sort((a, b) => b.count - a.count)
    .map((p) => ({
      template: p.template,
      count: p.count,
      percent: total > 0 ? Math.round((p.count / total) * 1000) / 10 : 0,
      sample: p.sample,
    }));
}

let patternsVisible = false;
let patternFilterTemplate = null;

const AVAILABLE_COLUMNS = [
  { id: 'time',            label: 'Time',            defaultWidth: 170, default: true,  type: 'time' },
  { id: 'level',           label: 'Level',           defaultWidth: 70,  default: true,  type: 'level' },
  { id: 'project',         label: 'Project',         defaultWidth: 130, default: false, type: 'ctx',  field: 'project_name' },
  { id: 'namespace',       label: 'Namespace',       defaultWidth: 130, default: true,  type: 'tag',  field: 'namespace',       excludeField: 'namespace' },
  { id: 'package',         label: 'Package',         defaultWidth: 140, default: true,  type: 'tag',  field: 'package_name',    excludeField: 'packageName' },
  { id: 'category',        label: 'Category',        defaultWidth: 110, default: false, type: 'tag',  field: 'category',        excludeField: 'category' },
  { id: 'message',         label: 'Message',         defaultWidth: 420, default: true,  type: 'message' },
  { id: 'status',          label: 'Status',          defaultWidth: 70,  default: true,  type: 'status' },
  { id: 'ids',             label: 'IDs',             defaultWidth: 320, default: true,  type: 'ids' },
  { id: 'member_id',       label: 'member_id',       defaultWidth: 140, default: false, type: 'ctx',  field: 'member_id' },
  { id: 'request_id',      label: 'request_id',      defaultWidth: 140, default: false, type: 'ctx',  field: 'request_id' },
  { id: 'order_id',        label: 'order_id',        defaultWidth: 160, default: false, type: 'ctx',  field: 'order_id' },
  { id: 'transaction_id',  label: 'transaction_id',  defaultWidth: 140, default: false, type: 'ctx',  field: 'transaction_id' },
  { id: 'trace_id',        label: 'trace_id',        defaultWidth: 140, default: false, type: 'ctx',  field: 'trace_id' },
  { id: 'session_id',      label: 'session_id',      defaultWidth: 140, default: false, type: 'ctx',  field: 'session_id' },
  { id: 'user_id',         label: 'user_id',         defaultWidth: 140, default: false, type: 'ctx',  field: 'user_id' },
  { id: 'package_version', label: 'package_version', defaultWidth: 100, default: false, type: 'plain', field: 'package_version' },
  { id: 'error_code',      label: 'error_code',      defaultWidth: 80,  default: false, type: 'plain', field: 'error_code' },
];

const COLUMN_STATE_KEY = 'lst:column-state';

function defaultColumnState() {
  return AVAILABLE_COLUMNS.filter((c) => c.default).map((c) => ({ id: c.id, width: c.defaultWidth }));
}

function loadColumnState() {
  try {
    const raw = localStorage.getItem(COLUMN_STATE_KEY);
    if (!raw) return defaultColumnState();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.length) return defaultColumnState();
    return parsed.filter((c) => AVAILABLE_COLUMNS.some((d) => d.id === c.id));
  } catch (_) {
    return defaultColumnState();
  }
}

function saveColumnState() {
  try { localStorage.setItem(COLUMN_STATE_KEY, JSON.stringify(columnState)); } catch (_) {}
}

function getColumnDef(id) {
  return AVAILABLE_COLUMNS.find((c) => c.id === id);
}

function gridTemplateColumns(state) {
  const tracks = state.map((c) => {
    const def = getColumnDef(c.id);
    if (def && def.type === 'message') return 'minmax(0, 1fr)';
    return c.width + 'px';
  });
  const hasMessage = state.some((c) => {
    const def = getColumnDef(c.id);
    return def && def.type === 'message';
  });
  if (!hasMessage) tracks.push('minmax(0, 1fr)');
  return `56px ${tracks.join(' ')}`;
}

let columnState = loadColumnState();

const HISTORY_KEY = 'lst:query-history';
const HISTORY_MAX = 5;
const HISTORY_ROWS_PER_ENTRY = 100;

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (_) { return []; }
}

function saveHistory(list) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
  } catch (_) {}
}

let queryHistory = [];
let lastQueryResult = null;
let activeHistoryIdx = -1;

function pushToHistory(entry) {
  queryHistory = [entry, ...queryHistory].slice(0, HISTORY_MAX);
  saveHistory(queryHistory);
  renderHistoryBar();
}

function clearHistory() {
  queryHistory = [];
  saveHistory(queryHistory);
  activeHistoryIdx = -1;
  renderHistoryBar();
}

function summarizeQuery(q) {
  if (!q) return '(empty)';
  const parts = [];
  if (q.namespace && q.namespace.length) parts.push(`ns=${q.namespace.join('|')}`);
  if (q.packageName && q.packageName.length) parts.push(`pkg=${q.packageName.join('|')}`);
  if (q.levelName && q.levelName.length) parts.push(`lv=${q.levelName.join('|')}`);
  if (q.messageSearch) parts.push(`msg="${q.messageSearch}"`);
  if (q.contextOr) parts.push(`ctx="${q.contextOr}"`);
  return parts.length ? parts.join(' · ') : '(無條件)';
}

function renderHistoryBar() {
  if (!queryHistory.length) {
    els.historyBar.classList.add('hidden');
    els.historyList.innerHTML = '';
    return;
  }
  els.historyBar.classList.remove('hidden');
  els.historyList.innerHTML = queryHistory.map((entry, i) => {
    const time = new Date(entry.savedAt).toLocaleTimeString('zh-TW', { hour12: false });
    const summary = entry.querySummary || summarizeQuery(entry.query);
    const isActive = i === activeHistoryIdx;
    return `<span class="history-item ${isActive ? 'active' : ''}" data-history-idx="${i}" title="${escapeHtml(summary)}">${time} <span class="h-count">${entry.data.length}</span> ${escapeHtml(summary.slice(0, 50))}${summary.length > 50 ? '…' : ''}</span>`;
  }).join('');
}

function loadHistoryEntry(idx) {
  const entry = queryHistory[idx];
  if (!entry) return;
  activeHistoryIdx = idx;
  renderHistoryBar();
  renderResults({ data: entry.data, meta: entry.meta });
}

const EXCLUDE_FIELDS = ['project', 'namespace', 'packageName', 'levelName', 'category', 'status'];
const excludeState = {
  project: [],
  namespace: [],
  packageName: [],
  levelName: [],
  category: [],
  status: [],
  contexts: [],
};

function addExclude(field, value) {
  if (!field || value == null || value === '') return;
  const v = String(value);
  if (field === 'context') {
    if (!excludeState.contexts.includes(v)) excludeState.contexts.push(v);
  } else if (EXCLUDE_FIELDS.includes(field)) {
    if (!excludeState[field].includes(v)) excludeState[field].push(v);
  }
  renderExcludeBar();
}

function removeExclude(field, value) {
  if (field === 'context') {
    excludeState.contexts = excludeState.contexts.filter((x) => x !== value);
  } else if (EXCLUDE_FIELDS.includes(field)) {
    excludeState[field] = excludeState[field].filter((x) => x !== value);
  }
  renderExcludeBar();
}

function clearExcludes() {
  EXCLUDE_FIELDS.forEach((f) => { excludeState[f] = []; });
  excludeState.contexts = [];
  renderExcludeBar();
}

function renderExcludeBar() {
  const chips = [];
  EXCLUDE_FIELDS.forEach((f) => {
    excludeState[f].forEach((v) => {
      chips.push({ field: f, value: v, label: `${f}=${v}` });
    });
  });
  excludeState.contexts.forEach((v) => {
    chips.push({ field: 'context', value: v, label: `context: ${v}` });
  });
  if (!chips.length) {
    els.excludeBar.classList.add('hidden');
    els.excludeChipList.innerHTML = '';
    return;
  }
  els.excludeBar.classList.remove('hidden');
  els.excludeChipList.innerHTML = chips.map((c) =>
    `<span class="exclude-chip">${escapeHtml(c.label)}<button type="button" data-excl-field="${escapeHtml(c.field)}" data-excl-value="${escapeHtml(c.value)}" title="移除">×</button></span>`
  ).join('');
}

let pendingQuery = null;

function setMsg(el, text, kind) {
  if (!text) {
    el.className = '';
    el.textContent = '';
    return;
  }
  el.className = `msg ${kind || 'info'}`;
  el.textContent = text;
}

function showLogin() {
  els.loginPanel.classList.remove('hidden');
  els.queryPanel.classList.add('hidden');
  els.userMenu.classList.add('hidden');
  els.userDropdown.classList.add('hidden');
  els.loginUser.focus();
}

function showQuery() {
  els.loginPanel.classList.add('hidden');
  els.queryPanel.classList.remove('hidden');
  els.userMenu.classList.remove('hidden');
  setMsg(els.loginMsg, '');
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  let body;
  try {
    body = await res.json();
  } catch (e) {
    body = { error: { code: 'internal_error', message: `non-JSON response (${res.status})` } };
  }
  return { status: res.status, body };
}

async function refreshStatus() {
  const { body } = await fetchJson('/api/status');
  const status = body.data || {};
  if (status.grafanaUrl) {
    try {
      const u = new URL(status.grafanaUrl);
      els.userHostname.textContent = u.hostname;
    } catch (_) {
      els.userHostname.textContent = status.grafanaUrl;
    }
    // Pre-fill login URL field and remember it
    if (els.loginUrl && !els.loginUrl.value) {
      els.loginUrl.value = status.grafanaUrl;
    }
    try { localStorage.setItem('lst:grafana-url', status.grafanaUrl); } catch (_) {}
  } else {
    // Restore from localStorage if server has no URL set
    try {
      const saved = localStorage.getItem('lst:grafana-url');
      if (saved && els.loginUrl && !els.loginUrl.value) els.loginUrl.value = saved;
    } catch (_) {}
  }
  if (status.hasCookie || status.hasToken) {
    showQuery();
  } else {
    showLogin();
  }
}

async function doLogin(user, password) {
  setMsg(els.loginMsg, '登入中…', 'info');
  els.loginBtn.disabled = true;

  const grafanaUrl = els.loginUrl ? els.loginUrl.value.trim() : '';
  const loginBody = { user, password };
  if (grafanaUrl) loginBody.grafanaUrl = grafanaUrl;

  const { status, body } = await fetchJson('/api/login', {
    method: 'POST',
    body: JSON.stringify(loginBody),
  });
  els.loginBtn.disabled = false;

  if (status === 200 && body.data && body.data.ok) {
    setMsg(els.loginMsg, '登入成功', 'success');
    if (grafanaUrl) {
      try { localStorage.setItem('lst:grafana-url', grafanaUrl); } catch (_) {}
      try {
        const u = new URL(grafanaUrl);
        els.userHostname.textContent = u.hostname;
      } catch (_) {
        els.userHostname.textContent = grafanaUrl;
      }
    }
    showQuery();
    if (pendingQuery) {
      const q = pendingQuery;
      pendingQuery = null;
      await doQuery(q);
    }
    return true;
  }

  const errMsg = (body.error && body.error.message) || '登入失敗';
  setMsg(els.loginMsg, errMsg, 'error');
  return false;
}

function collectQuery() {
  const { dataStart, dataEnd } = timePicker.getRange();
  return {
    dataStart,
    dataEnd,
    project: projectChip.getValues(),
    namespace: namespaceChip.getValues(),
    packageName: packageChip.getValues(),
    levelName: levelChip.getValues(),
    category: categoryChip.getValues(),
    status: statusChip.getValues(),
    excludeProject: [...excludeState.project],
    excludeNamespace: [...excludeState.namespace],
    excludePackageName: [...excludeState.packageName],
    excludeLevelName: [...excludeState.levelName],
    excludeCategory: [...excludeState.category],
    excludeStatus: [...excludeState.status],
    excludeContexts: [...excludeState.contexts],
    messageSearch: els.qMessage.value.trim(),
    contextOr: els.qContext.value.trim(),
    logSourceId: els.qSource.value,
    limit: Number(els.qLimit.value) || 500,
  };
}

let currentQueryController = null;

function setQueryRunningUi(running) {
  if (running) {
    els.queryBtn.textContent = '取消查詢';
    els.queryBtn.classList.add('cancelling');
    els.queryBtn.type = 'button';
    els.queryProgress.classList.add('active');
  } else {
    els.queryBtn.textContent = '查詢';
    els.queryBtn.classList.remove('cancelling');
    els.queryBtn.type = 'submit';
    els.queryProgress.classList.remove('active');
  }
}

async function doQuery(query) {
  if (currentQueryController) {
    currentQueryController.abort();
  }
  const controller = new AbortController();
  currentQueryController = controller;

  setMsg(els.queryMsg, '查詢中…', 'info');
  setQueryRunningUi(true);

  activeHistoryIdx = -1;
  renderHistoryBar();

  let status, body;
  try {
    const res = await fetchJson('/api/query', {
      method: 'POST',
      body: JSON.stringify(query),
      signal: controller.signal,
    });
    status = res.status;
    body = res.body;
  } catch (err) {
    if (err.name === 'AbortError') {
      setMsg(els.queryMsg, '已取消查詢', 'info');
    } else {
      setMsg(els.queryMsg, `查詢錯誤：${err.message || String(err)}`, 'error');
    }
    if (currentQueryController === controller) {
      currentQueryController = null;
      setQueryRunningUi(false);
    }
    return;
  }

  if (currentQueryController === controller) {
    currentQueryController = null;
    setQueryRunningUi(false);
  }

  if (status === 401 && body.error && body.error.code === 'auth_expired') {
    setMsg(els.queryMsg, '');
    pendingQuery = query;
    setMsg(els.loginMsg, 'Cookie 已過期，請重新登入，登入後會自動繼續剛剛的查詢', 'info');
    showLogin();
    return;
  }

  if (status !== 200) {
    const errMsg = (body.error && body.error.message) || `查詢失敗 (${status})`;
    setMsg(els.queryMsg, errMsg, 'error');
    return;
  }

  setMsg(els.queryMsg, '');
  lastQueryResult = { query, data: body.data || [], meta: body.meta || {} };
  renderResults(body);
}

let currentResultsKeywords = [];
let currentLogSourceId = '';
let currentResultsData = [];
const pageState = { page: 0, size: 50 };

function renderResults({ data, meta }) {
  els.resultsPanel.classList.remove('hidden');
  const took = meta.took_ms != null ? `${meta.took_ms}ms` : '—';
  const window = meta.window ? `${meta.window.start} → ${meta.window.end}` : '—';
  els.resultsMeta.textContent =
    `total=${meta.total} | fetched=${meta.fetched_total ?? meta.total} | took=${took} | window=${window}`;

  const messageKws = extractKeywords(meta.query && meta.query.messageSearch);
  const contextKws = extractKeywords(meta.query && meta.query.contextOr);
  const allKws = [...messageKws, ...contextKws];
  renderKeywordBar(meta.query || {}, messageKws, contextKws);

  currentResultsKeywords = allKws;
  currentLogSourceId = meta.query && meta.query.logSourceId ? meta.query.logSourceId : currentLogSourceId;
  currentResultsData = data || [];
  pageState.page = 0;
  patternFilterTemplate = null;
  renderPatternsPanel();
  renderTable();
}

function getDisplayData() {
  if (!patternFilterTemplate) return currentResultsData;
  return currentResultsData.filter((r) => normalizeMessageClient(r.message || r.msg || '') === patternFilterTemplate);
}

function renderPatternsPanel() {
  if (!els.patternsPanel) return;
  if (!patternsVisible || !currentResultsData.length) {
    els.patternsPanel.classList.add('hidden');
    els.patternsPanel.innerHTML = '';
    if (els.patternsToggle) els.patternsToggle.classList.toggle('active', patternsVisible);
    return;
  }
  els.patternsPanel.classList.remove('hidden');
  els.patternsToggle.classList.add('active');
  const patterns = detectPatternsClient(currentResultsData).slice(0, 20);
  const filterTip = patternFilterTemplate
    ? `<button type="button" class="pattern-clear" id="pattern-clear-btn">清除過濾</button>`
    : `<span class="patterns-filter-tip">點 pattern 過濾結果</span>`;
  const rows = patterns.map((p) => {
    const isActive = p.template === patternFilterTemplate;
    const tplHtml = escapeHtml(p.template).replace(/&lt;(DATE|EMAIL|IP|UUID|HEX|STR|PATH|N)&gt;/g, '<span class="ph">&lt;$1&gt;</span>');
    return `<div class="pattern-row ${isActive ? 'active' : ''}" data-pattern-template="${escapeHtml(p.template)}" title="${escapeHtml(p.sample)}">
      <span class="pattern-count">${p.count}×</span>
      <span class="pattern-pct">${p.percent}%</span>
      <span class="pattern-template">${tplHtml}</span>
    </div>`;
  }).join('');
  els.patternsPanel.innerHTML = `
    <div class="patterns-title">
      <span>🗂 Top ${patterns.length} message patterns（${currentResultsData.length} 筆 → ${patterns.length} 個 template）</span>
      ${filterTip}
    </div>
    ${rows}
  `;
}

function renderTable() {
  const displayData = getDisplayData();
  const total = displayData.length;
  if (!total) {
    els.resultsList.innerHTML = '<div class="empty">沒有符合條件的 log。</div>';
    return;
  }
  const size = pageState.size;
  const totalPages = Math.max(1, Math.ceil(total / size));
  if (pageState.page >= totalPages) pageState.page = totalPages - 1;
  if (pageState.page < 0) pageState.page = 0;
  const start = pageState.page * size;
  const end = Math.min(start + size, total);
  const slice = displayData.slice(start, end);

  const pagerHtml = `
    <div class="pager">
      <span>${start + 1}–${end} of ${total}</span>
      <span>每頁
        <select id="pager-size">
          ${[25, 50, 100, 200].map((n) => `<option value="${n}" ${n === size ? 'selected' : ''}>${n}</option>`).join('')}
        </select>
      </span>
      <button type="button" id="pager-prev" ${pageState.page === 0 ? 'disabled' : ''} title="上一頁">‹</button>
      <span>${pageState.page + 1} / ${totalPages}</span>
      <button type="button" id="pager-next" ${pageState.page >= totalPages - 1 ? 'disabled' : ''} title="下一頁">›</button>
    </div>
  `;

  if (!columnState.length) columnState = defaultColumnState();
  const gridStyle = `style="grid-template-columns: ${gridTemplateColumns(columnState)}"`;

  const headCells = columnState.map((c) => {
    const def = getColumnDef(c.id);
    const label = def ? def.label : c.id;
    return `<div class="col-header" data-col-id="${escapeHtml(c.id)}" draggable="true">${escapeHtml(label)}<div class="col-resize-handle" data-col-id="${escapeHtml(c.id)}"></div></div>`;
  }).join('');

  const headHtml = `
    <div class="log-grid log-head" ${gridStyle}>
      <div></div>
      ${headCells}
    </div>
  `;

  const rowsHtml = slice.map((row, i) => rowToTableRow(row, currentResultsKeywords, start + i, gridStyle)).join('');

  els.resultsList.innerHTML = `${pagerHtml}<div class="log-table">${headHtml}${rowsHtml}</div>`;

  const sizeSel = document.getElementById('pager-size');
  if (sizeSel) sizeSel.addEventListener('change', (e) => {
    pageState.size = Number(e.target.value) || 50;
    pageState.page = 0;
    renderTable();
  });
  const prev = document.getElementById('pager-prev');
  if (prev) prev.addEventListener('click', () => { pageState.page = Math.max(0, pageState.page - 1); renderTable(); });
  const next = document.getElementById('pager-next');
  if (next) next.addEventListener('click', () => { pageState.page = Math.min(totalPages - 1, pageState.page + 1); renderTable(); });
}

function cellForColumn(colDef, row, ctx, keywords) {
  if (!colDef) return '';
  switch (colDef.type) {
    case 'time': {
      const raw = row.datetime || row.timestamp || row.time || '';
      const d = parseDatetimeFlexible(raw);
      if (!d) return escapeHtml(String(raw));
      const iso = d.toISOString();
      return `<span title="${escapeHtml(iso)} (UTC) | raw: ${escapeHtml(String(raw))}">${escapeHtml(iso.replace('T', ' ').replace('Z', ''))}</span>`;
    }
    case 'level': {
      const lv = String(row.level_name || row.level || '').toUpperCase();
      if (!lv) return '';
      return `<span class="level level-${escapeHtml(lv)} excludable">${escapeHtml(lv)}<button type="button" class="excl-btn" data-excl-field="levelName" data-excl-value="${escapeHtml(lv)}" title="排除 level=${escapeHtml(lv)}">×</button></span>`;
    }
    case 'tag': {
      const value = row[colDef.field];
      if (value == null || value === '') return '';
      const v = String(value);
      const exclField = colDef.excludeField || colDef.field;
      return `<span class="ns-tag excludable">${escapeHtml(v)}<button type="button" class="excl-btn" data-excl-field="${escapeHtml(exclField)}" data-excl-value="${escapeHtml(v)}" title="排除 ${escapeHtml(colDef.field + '=' + v)}">×</button></span>`;
    }
    case 'message': {
      const raw = String(row.message || row.msg || '');
      const summaryRaw = raw.length > 240 ? raw.slice(0, 240) + '…' : raw;
      return `<span class="col-msg-text">${highlight(summaryRaw, keywords)}</span>`;
    }
    case 'status': {
      const status = pickStatusCode(row, ctx);
      if (status == null) return '';
      return `<span class="status-chip ${statusBucket(status)} excludable">${escapeHtml(String(status))}<button type="button" class="excl-btn" data-excl-field="status" data-excl-value="${escapeHtml(String(status))}" title="排除 status=${escapeHtml(String(status))}">×</button></span>`;
    }
    case 'ids': {
      const chips = WELL_KNOWN_IDS
        .filter((k) => ctx && ctx[k] != null && ctx[k] !== '')
        .map((k) => {
          const v = String(ctx[k]);
          return `<span class="ctx-chip ${k} excludable" data-ctx-key="${k}" data-ctx-value="${escapeHtml(v)}">${k}: ${escapeHtml(v)}<button type="button" class="excl-btn" data-excl-field="context" data-excl-value="${escapeHtml(k + ':' + v)}" title="排除 ${escapeHtml(k + '=' + v)}">×</button></span>`;
        }).join('');
      return `<div class="ctx-chips">${chips}</div>`;
    }
    case 'ctx': {
      const value = ctx ? ctx[colDef.field] : null;
      if (value == null || value === '') return '';
      const v = String(value);
      return `<span class="ctx-chip ${colDef.field} excludable" data-ctx-key="${colDef.field}" data-ctx-value="${escapeHtml(v)}">${escapeHtml(v)}<button type="button" class="excl-btn" data-excl-field="context" data-excl-value="${escapeHtml(colDef.field + ':' + v)}" title="排除 ${escapeHtml(colDef.field + '=' + v)}">×</button></span>`;
    }
    case 'plain': {
      const value = row[colDef.field];
      if (value == null || value === '') return '';
      return escapeHtml(String(value));
    }
  }
  return '';
}

function renderFieldsPanel() {
  if (!els.fieldsList) return;
  const search = (els.fieldsSearch && els.fieldsSearch.value || '').toLowerCase().trim();
  const selectedIds = new Set(columnState.map((c) => c.id));
  const items = AVAILABLE_COLUMNS
    .filter((c) => !search || c.id.toLowerCase().includes(search) || c.label.toLowerCase().includes(search))
    .map((c) => {
      const isSel = selectedIds.has(c.id);
      return `
        <div class="field-item ${isSel ? 'selected' : ''}" data-field-id="${escapeHtml(c.id)}">
          <span class="check">${isSel ? '✓' : ''}</span>
          <span class="field-label-text">${escapeHtml(c.label)}</span>
        </div>
      `;
    }).join('');
  els.fieldsList.innerHTML = items;
}

function toggleColumn(id) {
  const idx = columnState.findIndex((c) => c.id === id);
  if (idx >= 0) {
    columnState.splice(idx, 1);
  } else {
    const def = getColumnDef(id);
    if (!def) return;
    columnState.push({ id, width: def.defaultWidth });
  }
  saveColumnState();
  renderFieldsPanel();
  renderTable();
}

function resetColumns() {
  columnState = defaultColumnState();
  saveColumnState();
  renderFieldsPanel();
  renderTable();
}

function renderKeywordBar(query, messageKws, contextKws) {
  const ns = Array.isArray(query.namespace) ? query.namespace : (query.namespace ? String(query.namespace).split(',') : []);
  const pkg = Array.isArray(query.packageName) ? query.packageName : (query.packageName ? String(query.packageName).split(',') : []);
  const parts = [];
  if (messageKws.length) {
    parts.push(`<span class="kw-label">message:</span>` + messageKws.map((k) => `<span class="kw-chip">${escapeHtml(k)}</span>`).join(''));
  }
  if (contextKws.length) {
    parts.push(`<span class="kw-label">context:</span>` + contextKws.map((k) => `<span class="kw-chip ctx">${escapeHtml(k)}</span>`).join(''));
  }
  if (ns.filter(Boolean).length && ns[0] !== 'All') {
    parts.push(`<span class="kw-label">namespace:</span>` + ns.map((v) => `<span class="kw-chip ns">${escapeHtml(v)}</span>`).join(''));
  }
  if (pkg.filter(Boolean).length) {
    parts.push(`<span class="kw-label">package:</span>` + pkg.map((v) => `<span class="kw-chip pkg">${escapeHtml(v)}</span>`).join(''));
  }
  const existing = document.getElementById('results-kw-bar');
  if (existing) existing.remove();
  if (!parts.length) return;
  const bar = document.createElement('div');
  bar.id = 'results-kw-bar';
  bar.className = 'kw-bar';
  bar.innerHTML = parts.join(' &nbsp;');
  els.resultsMeta.insertAdjacentElement('afterend', bar);
}

function extractKeywords(input) {
  if (!input) return [];
  const tokens = [];
  const re = /"([^"]+)"|(\S+)/g;
  let m;
  while ((m = re.exec(input)) !== null) {
    const token = m[1] || m[2];
    if (!token) continue;
    const upper = token.toUpperCase();
    if (upper === 'OR' || upper === 'AND' || upper === 'NOT' || upper === '-') continue;
    tokens.push(token);
  }
  return tokens;
}

function highlight(text, keywords) {
  const safe = escapeHtml(text);
  if (!keywords || !keywords.length) return safe;
  const escaped = keywords.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(${escaped.join('|')})`, 'gi');
  return safe.replace(re, (m) => `<mark>${m}</mark>`);
}

function escapeHtml(value) {
  if (value == null) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const WELL_KNOWN_IDS = ['member_id', 'request_id', 'order_id', 'transaction_id', 'trace_id', 'session_id', 'user_id'];

function parseDatetimeFlexible(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === 'number') {
    let ms;
    if (v > 1e17) ms = Math.floor(v / 1e6);
    else if (v > 1e14) ms = Math.floor(v / 1e3);
    else if (v > 1e11) ms = v;
    else ms = v * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof v === 'string') {
    if (/^\d+$/.test(v.trim())) return parseDatetimeFlexible(Number(v.trim()));
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function parseContext(row) {
  if (row.context && typeof row.context === 'object') return row.context;
  const src = row.context_str || row.context;
  if (!src) return {};
  try { return JSON.parse(src); } catch (_) { return {}; }
}

function pickStatusCode(row, ctx) {
  const c = ctx || parseContext(row);
  const v = c.status_code != null ? c.status_code
    : c.status != null ? c.status
    : c.http_status != null ? c.http_status
    : c.statusCode != null ? c.statusCode
    : null;
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : v;
}

function statusBucket(code) {
  if (typeof code !== 'number') return '';
  if (code >= 500) return 's5xx';
  if (code >= 400) return 's4xx';
  if (code >= 300) return 's3xx';
  if (code >= 200) return 's2xx';
  return '';
}

const FOCUS_PRIORITY = {
  trace_id: 'trace', traceId: 'trace', request_id: 'trace', requestId: 'trace', correlation_id: 'trace', correlationId: 'trace',
  transaction_id: 'business', transactionId: 'business', txn_id: 'business', txnId: 'business',
  order_id: 'business', orderId: 'business', order_no: 'business', orderNo: 'business',
  member_id: 'business', memberId: 'business', user_id: 'business', userId: 'business',
  session_id: 'session', sessionId: 'session', idempotency_key: 'business',
};

const PRIORITY_LABEL = { trace: 'trace 推薦', business: '常用', session: 'session', broad: '寬', normal: '' };
const PRIORITY_ORDER = { trace: 0, business: 1, session: 2, normal: 3, broad: 4 };

function extractFocusCandidates(row) {
  const candidates = [];
  const ctx = parseContext(row);
  const seenKeys = new Set();
  ['namespace', 'package_name', 'category', 'level_name'].forEach((k) => {
    if (row[k] != null && row[k] !== '') {
      candidates.push({ key: k, value: String(row[k]), priority: 'broad' });
      seenKeys.add(k);
    }
  });
  const status = pickStatusCode(row, ctx);
  if (status != null) {
    candidates.push({ key: 'context.status_code', value: String(status), priority: 'broad' });
    seenKeys.add('status_code');
  }
  for (const [k, v] of Object.entries(ctx)) {
    if (v == null || v === '' || typeof v === 'object') continue;
    if (seenKeys.has(k)) continue;
    candidates.push({
      key: `context.${k}`,
      value: String(v),
      priority: FOCUS_PRIORITY[k] || 'normal',
    });
  }
  candidates.sort((a, b) => (PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]) || a.key.localeCompare(b.key));
  return candidates;
}

const WINDOW_OPTIONS = [
  { value: 30, label: '±30s' },
  { value: 60, label: '±1m' },
  { value: 120, label: '±2m' },
  { value: 300, label: '±5m' },
  { value: 600, label: '±10m' },
  { value: 1800, label: '±30m' },
];

const RECENT_RANGES_KEY = 'lst:recent-time-ranges';
const RECENT_RANGES_MAX = 5;

function loadRecentRanges() {
  try {
    const raw = localStorage.getItem(RECENT_RANGES_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (_) { return []; }
}

function saveRecentRanges(list) {
  try { localStorage.setItem(RECENT_RANGES_KEY, JSON.stringify(list)); } catch (_) {}
}

function pushRecentRange(range) {
  if (!range || !range.from || !range.to) return;
  const list = loadRecentRanges();
  const dedup = list.filter((r) => !(r.from === range.from && r.to === range.to));
  dedup.unshift({ ...range, savedAt: Date.now() });
  saveRecentRanges(dedup.slice(0, RECENT_RANGES_MAX));
  renderRecentRanges();
}

function removeRecentRange(from, to) {
  const list = loadRecentRanges().filter((r) => !(r.from === from && r.to === to));
  saveRecentRanges(list);
  renderRecentRanges();
}

function renderRecentRanges() {
  if (!els.timeRecent) return;
  const list = loadRecentRanges();
  if (!list.length) {
    els.timeRecent.innerHTML = `
      <div class="time-recent-title">📜 最近用過</div>
      <div class="time-recent-empty">套用過的時間範圍會記在這裡</div>
    `;
    return;
  }
  const items = list.map((r) => {
    const label = shortTimeLabel(r.from, r.to, r.label || '');
    const detail = `${r.from} → ${r.to}`;
    return `
      <div class="time-recent-item" data-recent-from="${escapeHtml(r.from)}" data-recent-to="${escapeHtml(r.to)}" title="${escapeHtml(detail)}">
        <span class="recent-label">${escapeHtml(label)}</span>
        <button type="button" class="recent-del" data-del-from="${escapeHtml(r.from)}" data-del-to="${escapeHtml(r.to)}" title="移除">×</button>
      </div>
    `;
  }).join('');
  els.timeRecent.innerHTML = `
    <div class="time-recent-title">📜 最近用過</div>
    <div class="time-recent-list">${items}</div>
  `;
}

function getSavedWindow() {
  try {
    const v = Number(sessionStorage.getItem('lst:focus-window-seconds'));
    return WINDOW_OPTIONS.some((o) => o.value === v) ? v : 60;
  } catch (_) { return 60; }
}

function saveWindow(seconds) {
  try { sessionStorage.setItem('lst:focus-window-seconds', String(seconds)); } catch (_) {}
}

function renderFocusPicker(row, idx) {
  const candidates = extractFocusCandidates(row);
  if (!candidates.length) {
    return `<div class="focus-empty">此 row 沒有可作為 focus 的欄位</div>`;
  }
  const defaultKey = candidates[0].key;
  const savedWindow = getSavedWindow();
  const windowSel = WINDOW_OPTIONS
    .map((o) => `<option value="${o.value}" ${o.value === savedWindow ? 'selected' : ''}>${escapeHtml(o.label)}</option>`)
    .join('');
  const radios = candidates.map((c, i) => {
    const id = `focus-${idx}-${i}`;
    const valShort = c.value.length > 60 ? c.value.slice(0, 60) + '…' : c.value;
    const badge = PRIORITY_LABEL[c.priority]
      ? `<span class="focus-badge focus-badge-${c.priority}">${escapeHtml(PRIORITY_LABEL[c.priority])}</span>`
      : '';
    return `
      <label class="focus-item" for="${id}">
        <input type="radio" name="focus-${idx}" id="${id}" value="${escapeHtml(c.key)}" data-focus-value="${escapeHtml(c.value)}" data-focus-priority="${c.priority}" ${c.key === defaultKey ? 'checked' : ''}>
        <span class="focus-key">${escapeHtml(c.key)}</span>
        <span class="focus-eq">=</span>
        <span class="focus-value" title="${escapeHtml(c.value)}">${escapeHtml(valShort)}</span>
        ${badge}
      </label>
    `;
  }).join('');
  const hasTrace = candidates.some((c) => c.priority === 'trace');
  const autoTraceBtn = hasTrace
    ? `<button type="button" class="focus-auto-trace" data-focus-idx="${idx}" title="沿 trace_id 跨 namespace 找 ±5min">💡 自動 trace</button>`
    : '';
  return `
    <div class="focus-picker" data-focus-idx="${idx}">
      <div class="focus-head">
        <span class="focus-title">🎯 聚焦查詢</span>
        <label class="focus-window-wrap">視窗
          <select class="focus-window" data-focus-idx="${idx}">${windowSel}</select>
        </label>
        <label class="focus-xns-wrap" title="跨 namespace（trace follow）">
          <input type="checkbox" class="focus-xns" data-focus-idx="${idx}"> 跨 namespace
        </label>
      </div>
      <div class="focus-list">${radios}</div>
      <div class="focus-actions">
        <button type="button" class="focus-run" data-focus-idx="${idx}">🔍 聚焦查詢</button>
        ${autoTraceBtn}
      </div>
    </div>
  `;
}

function rowToTableRow(row, keywords, idx, gridStyle) {
  const ctx = parseContext(row);
  const rawMsg = String(row.message || row.msg || '');
  const fullMsg = highlight(rawMsg, keywords);
  const ctxJson = JSON.stringify(ctx, null, 2);

  const cells = columnState.map((c) => {
    const def = getColumnDef(c.id);
    const isMsg = def && def.type === 'message';
    return `<div${isMsg ? ' class="col-msg"' : ''}>${cellForColumn(def, row, ctx, keywords)}</div>`;
  }).join('');

  const bodyFields = Object.entries(row)
    .filter(([k]) => !['datetime', 'level', 'level_name', 'namespace', 'package_name', 'message', 'msg', 'category', 'context', 'context_str', 'title'].includes(k))
    .map(([k, v]) => {
      let val = v;
      if (typeof v === 'object' && v !== null) {
        try { val = JSON.stringify(v, null, 2); } catch (_) { val = String(v); }
      }
      return `<div class="field-label">${escapeHtml(k)}</div><pre>${highlight(String(val == null ? '' : val), keywords)}</pre>`;
    })
    .join('');

  const rowDate = parseDatetimeFlexible(row.datetime || row.timestamp || row.time);
  const rowIso = rowDate ? rowDate.toISOString() : '';

  return `
    <div class="log-grid log-row" data-row-idx="${idx}" data-row-iso="${escapeHtml(rowIso)}" ${gridStyle}>
      <div class="row-controls">
        <span class="chevron">›</span>
        <button type="button" class="trace-btn" data-trace-idx="${idx}" title="追蹤 ±${getTraceWindowSeconds() / 60}m（重打主查詢）">📍</button>
      </div>
      ${cells}
    </div>
    <div class="log-expand" data-row-idx="${idx}">
      <div class="row-msg"><pre>${fullMsg}</pre></div>
      <div class="field-label">context</div>
      <pre>${highlight(ctxJson, keywords)}</pre>
      ${bodyFields}
      ${renderFocusPicker(row, idx)}
      <div class="sub-expand" data-sub-idx="${idx}"></div>
    </div>
  `;
}

class ChipInput {
  constructor(rootEl, options = {}) {
    this.root = rootEl;
    this.storageKey = options.storageKey || rootEl.dataset.storageKey || '';
    this.placeholder = options.placeholder || rootEl.dataset.placeholder || '';
    this.maxHistory = options.maxHistory || 20;
    this.chips = [];
    this.history = this.loadHistory();
    this.render();
    this.attachEvents();
  }

  loadHistory() {
    if (!this.storageKey) return [];
    try {
      const raw = localStorage.getItem(this.storageKey);
      return raw ? JSON.parse(raw) : [];
    } catch (_) {
      return [];
    }
  }

  saveHistory() {
    if (!this.storageKey) return;
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(this.history));
    } catch (_) {}
  }

  pushHistory(value) {
    this.history = [value, ...this.history.filter((v) => v !== value)].slice(0, this.maxHistory);
    this.saveHistory();
  }

  removeHistory(value) {
    this.history = this.history.filter((v) => v !== value);
    this.saveHistory();
    this.renderHistory();
  }

  addChip(value) {
    const v = String(value || '').trim();
    if (!v) return;
    if (this.chips.includes(v)) return;
    this.chips.push(v);
    this.pushHistory(v);
    this.renderChips();
    this.input.value = '';
    this.renderHistory();
  }

  removeChip(value) {
    this.chips = this.chips.filter((v) => v !== value);
    this.renderChips();
    this.renderHistory();
  }

  getValues() {
    return [...this.chips];
  }

  render() {
    this.root.innerHTML = '';
    this.chipList = document.createElement('span');
    this.chipList.className = 'chip-list';
    this.chipList.style.display = 'contents';
    this.input = document.createElement('input');
    this.input.type = 'text';
    this.input.className = 'chip-text';
    this.input.placeholder = this.placeholder;
    this.input.autocomplete = 'off';
    this.historyEl = document.createElement('div');
    this.historyEl.className = 'chip-history hidden';
    this.root.appendChild(this.chipList);
    this.root.appendChild(this.input);
    this.root.appendChild(this.historyEl);
    this.renderChips();
    this.renderHistory();
  }

  renderChips() {
    this.chipList.innerHTML = this.chips
      .map(
        (v) =>
          `<span class="chip"><span>${escapeHtml(v)}</span><button type="button" data-chip-value="${escapeHtml(
            v
          )}" tabindex="-1">×</button></span>`
      )
      .join('');
  }

  renderHistory() {
    const candidates = this.history.filter((v) => !this.chips.includes(v));
    if (!candidates.length) {
      this.historyEl.innerHTML = '<div class="chip-history-empty">沒有歷史紀錄</div>';
      return;
    }
    this.historyEl.innerHTML = candidates
      .map(
        (v) => `
          <div class="chip-history-item" data-history-value="${escapeHtml(v)}">
            <span class="chip-history-text">${escapeHtml(v)}</span>
            <button type="button" class="chip-history-delete" data-history-delete="${escapeHtml(
              v
            )}" tabindex="-1" title="從歷史移除">×</button>
          </div>
        `
      )
      .join('');
  }

  attachEvents() {
    this.root.addEventListener('click', (e) => {
      if (e.target === this.root) this.input.focus();
    });

    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ',') {
        e.preventDefault();
        this.addChip(this.input.value);
      } else if (e.key === 'Backspace' && !this.input.value && this.chips.length) {
        this.removeChip(this.chips[this.chips.length - 1]);
      } else if (e.key === 'Escape') {
        this.historyEl.classList.add('hidden');
      }
    });

    this.input.addEventListener('focus', () => {
      this.renderHistory();
      this.historyEl.classList.remove('hidden');
    });

    this.input.addEventListener('blur', () => {
      setTimeout(() => this.historyEl.classList.add('hidden'), 150);
    });

    this.chipList.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-chip-value]');
      if (btn) {
        e.preventDefault();
        this.removeChip(btn.dataset.chipValue);
        this.input.focus();
      }
    });

    this.historyEl.addEventListener('mousedown', (e) => {
      const delBtn = e.target.closest('[data-history-delete]');
      if (delBtn) {
        e.preventDefault();
        this.removeHistory(delBtn.dataset.historyDelete);
        return;
      }
      const item = e.target.closest('[data-history-value]');
      if (item) {
        e.preventDefault();
        this.addChip(item.dataset.historyValue);
        this.input.focus();
      }
    });
  }
}

const QUICK_RANGES = [
  { label: 'Last 5 minutes',  short: '5m',  from: 'now-5m',  to: 'now' },
  { label: 'Last 15 minutes', short: '15m', from: 'now-15m', to: 'now' },
  { label: 'Last 30 minutes', short: '30m', from: 'now-30m', to: 'now' },
  { label: 'Last 1 hour',     short: '1h',  from: 'now-1h',  to: 'now' },
  { label: 'Last 3 hours',    short: '3h',  from: 'now-3h',  to: 'now' },
  { label: 'Last 6 hours',    short: '6h',  from: 'now-6h',  to: 'now' },
  { label: 'Last 12 hours',   short: '12h', from: 'now-12h', to: 'now' },
  { label: 'Last 24 hours',   short: '24h', from: 'now-24h', to: 'now' },
  { label: 'Last 2 days',     short: '2d',  from: 'now-2d',  to: 'now' },
];

function shortTimeLabel(from, to, fallback) {
  const matched = QUICK_RANGES.find((r) => r.from === from && r.to === to);
  if (matched) return matched.short;
  const rel = String(from).match(/^now\s*-\s*(\d+)\s*([smhd])$/i);
  if (rel && String(to).trim().toLowerCase() === 'now') {
    return `${rel[1]}${rel[2].toLowerCase()}`;
  }
  if (fallback && fallback !== from + ' → ' + to) return fallback;
  const cleanFrom = String(from).replace(/^now-?/, '').slice(0, 10);
  const cleanTo = String(to).replace(/^now-?/, '').slice(0, 10);
  return `${cleanFrom} → ${cleanTo}`;
}

function toDatetimeLocalValue(date) {
  if (!date || Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function parseDateTimeToken(token) {
  const t = String(token || '').trim();
  if (!t) throw new Error('時間不能為空');
  if (t.toLowerCase() === 'now') return new Date();
  const rel = t.match(/^now\s*-\s*(\d+)\s*([smhd])$/i);
  if (rel) {
    const n = Number(rel[1]);
    const unit = rel[2].toLowerCase();
    const ms = unit === 's' ? n * 1000
      : unit === 'm' ? n * 60 * 1000
      : unit === 'h' ? n * 3600 * 1000
      : n * 86400 * 1000;
    return new Date(Date.now() - ms);
  }
  const normalized = t.replace('T', ' ');
  const dm = normalized.match(/^(\d{4})-(\d{2})-(\d{2})[ ]+(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (dm) {
    return new Date(
      Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]),
      Number(dm[4]), Number(dm[5]), Number(dm[6] || 0)
    );
  }
  const d = new Date(t);
  if (!Number.isNaN(d.getTime())) return d;
  throw new Error(`時間格式錯誤：${token}`);
}

class TimePicker {
  constructor(refs) {
    this.refs = refs;
    this.state = { from: 'now-15m', to: 'now', label: 'Last 15 minutes' };
    this.renderQuickRanges();
    this.attachEvents();
    this.updateDisplay();
  }

  renderQuickRanges() {
    this.refs.quickList.innerHTML = QUICK_RANGES.map(
      (r) => `<button type="button" data-from="${escapeHtml(r.from)}" data-to="${escapeHtml(r.to)}" data-label="${escapeHtml(r.label)}">${escapeHtml(r.label)}</button>`
    ).join('');
  }

  attachEvents() {
    this.refs.trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePanel();
    });

    this.refs.quickList.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-from]');
      if (!btn) return;
      this.setRange(btn.dataset.from, btn.dataset.to, btn.dataset.label);
      this.closePanel();
    });

    this.refs.apply.addEventListener('click', (e) => {
      e.preventDefault();
      const from = this.refs.from.value.trim();
      const to = this.refs.to.value.trim();
      if (!from || !to) {
        alert('From / To 不能為空');
        return;
      }
      try {
        parseDateTimeToken(from);
        parseDateTimeToken(to);
      } catch (err) {
        alert(err.message);
        return;
      }
      this.setRange(from, to, `${from} → ${to}`);
      this.closePanel();
    });

    [this.refs.from, this.refs.to].forEach((input) => {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.refs.apply.click();
        }
      });
    });

    const syncCal = (calInput, textInput) => {
      calInput.addEventListener('change', () => {
        if (!calInput.value) return;
        textInput.value = calInput.value.replace('T', ' ');
        textInput.focus();
      });
    };
    syncCal(this.refs.fromCal, this.refs.from);
    syncCal(this.refs.toCal, this.refs.to);

    document.addEventListener('click', (e) => {
      if (this.refs.panel.classList.contains('hidden')) return;
      if (this.refs.panel.contains(e.target) || this.refs.trigger.contains(e.target)) return;
      this.closePanel();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.closePanel();
    });
  }

  setRange(from, to, label) {
    this.state = { from, to, label };
    this.refs.from.value = from;
    this.refs.to.value = to;
    this.updateDisplay();
    this.markActiveQuick();
    pushRecentRange({ from, to, label });
  }

  updateDisplay() {
    this.refs.display.textContent = shortTimeLabel(this.state.from, this.state.to, this.state.label);
    this.refs.display.title = this.state.label;
  }

  markActiveQuick() {
    this.refs.quickList.querySelectorAll('button[data-from]').forEach((b) => {
      b.classList.toggle(
        'active',
        b.dataset.from === this.state.from && b.dataset.to === this.state.to
      );
    });
  }

  togglePanel() {
    if (this.refs.panel.classList.contains('hidden')) this.openPanel();
    else this.closePanel();
  }

  openPanel() {
    this.refs.from.value = this.state.from;
    this.refs.to.value = this.state.to;
    this.syncCalFromText('from');
    this.syncCalFromText('to');
    this.markActiveQuick();
    this.refs.panel.classList.remove('hidden');
  }

  syncCalFromText(which) {
    const text = which === 'from' ? this.refs.from : this.refs.to;
    const cal = which === 'from' ? this.refs.fromCal : this.refs.toCal;
    try {
      cal.value = toDatetimeLocalValue(parseDateTimeToken(text.value));
    } catch (_) {
      cal.value = '';
    }
  }

  closePanel() {
    this.refs.panel.classList.add('hidden');
  }

  getRange() {
    const start = parseDateTimeToken(this.state.from);
    const end = parseDateTimeToken(this.state.to);
    return { dataStart: start.toISOString(), dataEnd: end.toISOString() };
  }
}

const timePicker = new TimePicker({
  trigger: els.timeTrigger,
  display: els.timeDisplay,
  panel: els.timePanel,
  from: els.timeFrom,
  fromCal: els.timeFromCal,
  to: els.timeTo,
  toCal: els.timeToCal,
  apply: els.timeApply,
  quickList: els.timeQuickList,
});

renderRecentRanges();
if (els.timeRecent) {
  els.timeRecent.addEventListener('click', (e) => {
    const del = e.target.closest('.recent-del');
    if (del) {
      e.stopPropagation();
      removeRecentRange(del.dataset.delFrom, del.dataset.delTo);
      return;
    }
    const item = e.target.closest('.time-recent-item');
    if (!item) return;
    const from = item.dataset.recentFrom;
    const to = item.dataset.recentTo;
    timePicker.setRange(from, to, shortTimeLabel(from, to, ''));
  });
}

const projectChip = new ChipInput(els.qProject);
const namespaceChip = new ChipInput(els.qNamespace);
const packageChip = new ChipInput(els.qPackage);
const levelChip = new ChipInput(els.qLevel);
const categoryChip = new ChipInput(els.qCategory);
const statusChip = new ChipInput(els.qStatus);

els.loginForm.addEventListener('submit', (e) => {
  e.preventDefault();
  doLogin(els.loginUser.value, els.loginPassword.value);
});

els.queryForm.addEventListener('submit', (e) => {
  e.preventDefault();
  doQuery(collectQuery());
});

els.queryBtn.addEventListener('click', (e) => {
  if (els.queryBtn.classList.contains('cancelling')) {
    e.preventDefault();
    if (currentQueryController) currentQueryController.abort();
  }
});

els.resultsList.addEventListener('click', (e) => {
  const traceBtn = e.target.closest('.trace-btn');
  if (traceBtn) {
    e.stopPropagation();
    traceFromRow(traceBtn.dataset.traceIdx);
    return;
  }
  const exclBtn = e.target.closest('.excl-btn');
  if (exclBtn) {
    e.stopPropagation();
    addExclude(exclBtn.dataset.exclField, exclBtn.dataset.exclValue);
    return;
  }
  const focusRun = e.target.closest('.focus-run');
  if (focusRun) {
    e.stopPropagation();
    runFocusedFromPicker(focusRun.dataset.focusIdx);
    return;
  }
  const autoTrace = e.target.closest('.focus-auto-trace');
  if (autoTrace) {
    e.stopPropagation();
    runAutoTrace(autoTrace.dataset.focusIdx);
    return;
  }
  if (e.target.closest('.focus-picker')) {
    return; // 別讓 picker 內的 click 觸發 row toggle
  }
  const ctxChip = e.target.closest('.ctx-chip');
  if (ctxChip) {
    e.stopPropagation();
    const row = ctxChip.closest('.log-row') || (ctxChip.closest('.log-expand') && ctxChip.closest('.log-expand').previousElementSibling);
    if (!row) return;
    const idx = row.dataset.rowIdx;
    runFocusedQuery({
      idx,
      rowIso: row.dataset.rowIso,
      key: ctxChip.dataset.ctxKey,
      value: ctxChip.dataset.ctxValue,
      windowSeconds: getSavedWindow(),
      crossNamespace: false,
    });
    return;
  }
  const row = e.target.closest('.log-row');
  if (row) {
    row.classList.toggle('open');
  }
});

async function runFocusedQuery({ idx, rowIso, key, value, windowSeconds, crossNamespace }) {
  const row = els.resultsList.querySelector(`.log-row[data-row-idx="${idx}"]`);
  const expand = els.resultsList.querySelector(`.log-expand[data-row-idx="${idx}"]`);
  const subExpand = expand && expand.querySelector(`.sub-expand[data-sub-idx="${idx}"]`);
  if (!row || !subExpand) return;

  row.classList.add('open');

  if (!rowIso) {
    subExpand.innerHTML = '<div class="sub-error">無法解析此 row 的時間</div>';
    subExpand.classList.add('open');
    return;
  }

  subExpand.innerHTML = `<div class="sub-loading">查詢 ±${Math.round(windowSeconds)}s 內同 ${escapeHtml(key)}=${escapeHtml(value)} 的 log…</div>`;
  subExpand.classList.add('open');

  const payload = {
    anchor: rowIso,
    key,
    value,
    window_seconds: windowSeconds,
    cross_namespace: !!crossNamespace,
    logSourceId: currentLogSourceId || els.qSource.value,
    limit: 100,
  };

  try {
    const { status, body } = await fetchJson('/api/correlate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (status !== 200) {
      const msg = (body.error && body.error.message) || `查詢失敗 (${status})`;
      subExpand.innerHTML = `<div class="sub-error">${escapeHtml(msg)}</div>`;
      return;
    }
    renderSubResults(subExpand, body, { key, value, anchorIso: rowIso, windowSeconds, crossNamespace });
  } catch (err) {
    subExpand.innerHTML = `<div class="sub-error">${escapeHtml(err.message || String(err))}</div>`;
  }
}

function runFocusedFromPicker(idx, opts = {}) {
  const row = els.resultsList.querySelector(`.log-row[data-row-idx="${idx}"]`);
  const picker = els.resultsList.querySelector(`.focus-picker[data-focus-idx="${idx}"]`);
  if (!row || !picker) return;
  const radio = picker.querySelector('input[type="radio"]:checked');
  if (!radio) { alert('請先選一個 focus 欄位'); return; }
  const windowSelect = picker.querySelector('.focus-window');
  const xnsBox = picker.querySelector('.focus-xns');
  const windowSeconds = Number(windowSelect.value) || 60;
  saveWindow(windowSeconds);
  const crossNamespace = opts.crossNamespace != null ? opts.crossNamespace : (xnsBox ? xnsBox.checked : false);
  const key = opts.key || radio.value;
  const value = opts.value || radio.dataset.focusValue;
  runFocusedQuery({
    idx,
    rowIso: row.dataset.rowIso,
    key,
    value,
    windowSeconds: opts.windowSeconds || windowSeconds,
    crossNamespace,
  });
}

function runAutoTrace(idx) {
  const row = els.resultsList.querySelector(`.log-row[data-row-idx="${idx}"]`);
  const picker = els.resultsList.querySelector(`.focus-picker[data-focus-idx="${idx}"]`);
  if (!row || !picker) return;
  const traceRadio = picker.querySelector('input[type="radio"][data-focus-priority="trace"]');
  if (!traceRadio) { alert('此 row 無 trace 級 ID'); return; }
  traceRadio.checked = true;
  const xnsBox = picker.querySelector('.focus-xns');
  if (xnsBox) xnsBox.checked = true;
  const winSelect = picker.querySelector('.focus-window');
  if (winSelect) winSelect.value = '300';
  runFocusedFromPicker(idx, { windowSeconds: 300, crossNamespace: true, key: traceRadio.value, value: traceRadio.dataset.focusValue });
}

function traceFromRow(idx) {
  const row = els.resultsList.querySelector(`.log-row[data-row-idx="${idx}"]`);
  if (!row) return;
  const rowIso = row.dataset.rowIso;
  if (!rowIso) { setMsg(els.queryMsg, '無法解析此 row 的時間', 'error'); return; }
  const windowSec = getTraceWindowSeconds();
  const anchorMs = new Date(rowIso).getTime();
  if (!Number.isFinite(anchorMs)) { setMsg(els.queryMsg, '錨點時間無效', 'error'); return; }
  const startIso = new Date(anchorMs - windowSec * 1000).toISOString();
  const endIso = new Date(anchorMs + windowSec * 1000).toISOString();
  const winLabel = formatWindowLabel(windowSec);
  timePicker.setRange(startIso, endIso, `📍 ${winLabel} around ${new Date(rowIso).toLocaleTimeString('zh-TW', { hour12: false })}`);
  doQuery(collectQuery());
}

function formatWindowLabel(seconds) {
  if (seconds >= 3600) return `±${Math.round(seconds / 3600)}h`;
  if (seconds >= 60) return `±${Math.round(seconds / 60)}m`;
  return `±${seconds}s`;
}

function renderSubResults(container, body, { key, value, anchorIso, windowSeconds, crossNamespace }) {
  const data = body.data || [];
  const winLabel = formatWindowLabel(windowSeconds || 90);
  const xnsBadge = crossNamespace ? '<span class="pill pill-trace">跨 namespace</span>' : '';
  const headerTitle = `🔍 同 <strong>${escapeHtml(key)}</strong>=<code>${escapeHtml(value)}</code> 的相鄰 log`;
  if (!data.length) {
    container.innerHTML = `
      <div class="sub-expand-title">
        ${headerTitle}
        <span class="pill">${winLabel} / 0 筆</span>
        ${xnsBadge}
      </div>
      <div class="sub-loading">沒有符合條件的相鄰 log（試試擴大視窗或勾「跨 namespace」）。</div>
    `;
    return;
  }
  const anchorMs = anchorIso ? new Date(anchorIso).getTime() : 0;
  const rows = data.map((row) => {
    const rawTs = row.datetime || row.timestamp || row.time || '';
    const tsDate = parseDatetimeFlexible(rawTs);
    const ts = tsDate ? tsDate.toISOString() : String(rawTs);
    const lv = String(row.level_name || row.level || 'INFO').toUpperCase();
    const msg = String(row.message || row.msg || '');
    const ns = row.namespace || '';
    const tsMs = tsDate ? tsDate.getTime() : NaN;
    const isAnchor = anchorMs && Number.isFinite(tsMs) && Math.abs(tsMs - anchorMs) < 1000;
    const nsTag = crossNamespace && ns ? ` <span class="sub-ns">${escapeHtml(ns)}</span>` : '';
    return `
      <div class="sub-row ${isAnchor ? 'anchor' : ''}">
        <span class="ts">${escapeHtml(ts)}${isAnchor ? ' ◀' : ''}</span>
        <span class="lv ${escapeHtml(lv)}">${escapeHtml(lv)}</span>
        <span class="msg">${nsTag}${highlight(msg, [value, ...currentResultsKeywords])}</span>
      </div>
    `;
  }).join('');
  container.innerHTML = `
    <div class="sub-expand-title">
      ${headerTitle}
      <span class="pill">${winLabel} / ${data.length} 筆</span>
      ${xnsBadge}
    </div>
    ${rows}
  `;
}

els.excludeChipList.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-excl-field]');
  if (!btn) return;
  removeExclude(btn.dataset.exclField, btn.dataset.exclValue);
});

els.excludeClear.addEventListener('click', clearExcludes);

els.historyList.addEventListener('click', (e) => {
  const item = e.target.closest('.history-item[data-history-idx]');
  if (!item) return;
  loadHistoryEntry(Number(item.dataset.historyIdx));
});

els.historyClear.addEventListener('click', clearHistory);

if (els.traceWindow) {
  els.traceWindow.value = String(getTraceWindowSeconds());
  els.traceWindow.addEventListener('change', (e) => {
    setTraceWindowSeconds(Number(e.target.value) || 120);
    if (currentResultsData.length) renderTable();
  });
}

if (els.patternsToggle) {
  els.patternsToggle.addEventListener('click', () => {
    patternsVisible = !patternsVisible;
    if (!patternsVisible) patternFilterTemplate = null;
    renderPatternsPanel();
    renderTable();
  });
}
if (els.patternsPanel) {
  els.patternsPanel.addEventListener('click', (e) => {
    const clearBtn = e.target.closest('#pattern-clear-btn');
    if (clearBtn) {
      patternFilterTemplate = null;
      pageState.page = 0;
      renderPatternsPanel();
      renderTable();
      return;
    }
    const row = e.target.closest('.pattern-row');
    if (!row) return;
    const tpl = row.dataset.patternTemplate;
    patternFilterTemplate = (patternFilterTemplate === tpl) ? null : tpl;
    pageState.page = 0;
    renderPatternsPanel();
    renderTable();
  });
}

if (els.saveHistoryBtn) {
  els.saveHistoryBtn.addEventListener('click', () => {
    if (!lastQueryResult || !lastQueryResult.data || !lastQueryResult.data.length) return;
    const size = pageState.size;
    const start = pageState.page * size;
    const end = Math.min(start + size, lastQueryResult.data.length);
    const pageSlice = lastQueryResult.data.slice(start, end).slice(0, HISTORY_ROWS_PER_ENTRY);
    pushToHistory({
      savedAt: Date.now(),
      query: lastQueryResult.query,
      querySummary: summarizeQuery(lastQueryResult.query) + ` (P${pageState.page + 1})`,
      data: pageSlice,
      meta: lastQueryResult.meta,
    });
    els.saveHistoryBtn.classList.add('saved');
    els.saveHistoryBtn.textContent = '✓ 已存';
    setTimeout(() => {
      els.saveHistoryBtn.classList.remove('saved');
      els.saveHistoryBtn.textContent = '💾 儲存到歷史';
    }, 1500);
  });
}

queryHistory = loadHistory();
renderHistoryBar();

if (els.fieldsList) {
  els.fieldsList.addEventListener('click', (e) => {
    const item = e.target.closest('.field-item[data-field-id]');
    if (!item) return;
    toggleColumn(item.dataset.fieldId);
  });
}
if (els.fieldsSearch) {
  els.fieldsSearch.addEventListener('input', renderFieldsPanel);
}
if (els.fieldsReset) {
  els.fieldsReset.addEventListener('click', resetColumns);
}
if (els.fieldsCollapse) {
  const FIELDS_COLLAPSED_KEY = 'lst:fields-collapsed';
  const initCollapsed = localStorage.getItem(FIELDS_COLLAPSED_KEY) === '1';
  if (initCollapsed) els.fieldsPanel.classList.add('collapsed');
  els.fieldsCollapse.addEventListener('click', () => {
    const next = !els.fieldsPanel.classList.contains('collapsed');
    els.fieldsPanel.classList.toggle('collapsed', next);
    if (next) localStorage.setItem(FIELDS_COLLAPSED_KEY, '1');
    else localStorage.removeItem(FIELDS_COLLAPSED_KEY);
  });
}

(function attachColumnDragAndResize() {
  let dragSource = null;
  let resizing = null;

  els.resultsList.addEventListener('dragstart', (e) => {
    const header = e.target.closest('.col-header');
    if (!header) return;
    dragSource = header.dataset.colId;
    header.classList.add('dragging');
    try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragSource); } catch (_) {}
  });
  els.resultsList.addEventListener('dragend', () => {
    document.querySelectorAll('.col-header.dragging').forEach((x) => x.classList.remove('dragging'));
    document.querySelectorAll('.col-header.drop-target').forEach((x) => x.classList.remove('drop-target'));
    dragSource = null;
  });
  els.resultsList.addEventListener('dragover', (e) => {
    const header = e.target.closest('.col-header');
    if (!header || !dragSource || header.dataset.colId === dragSource) return;
    e.preventDefault();
    try { e.dataTransfer.dropEffect = 'move'; } catch (_) {}
    document.querySelectorAll('.col-header.drop-target').forEach((x) => x.classList.remove('drop-target'));
    header.classList.add('drop-target');
  });
  els.resultsList.addEventListener('drop', (e) => {
    const header = e.target.closest('.col-header');
    if (!header || !dragSource) return;
    e.preventDefault();
    const targetId = header.dataset.colId;
    if (dragSource === targetId) return;
    const srcIdx = columnState.findIndex((c) => c.id === dragSource);
    const tgtIdx = columnState.findIndex((c) => c.id === targetId);
    if (srcIdx < 0 || tgtIdx < 0) return;
    const [moved] = columnState.splice(srcIdx, 1);
    const newIdx = srcIdx < tgtIdx ? tgtIdx : tgtIdx;
    columnState.splice(newIdx, 0, moved);
    saveColumnState();
    renderTable();
  });

  els.resultsList.addEventListener('mousedown', (e) => {
    const handle = e.target.closest('.col-resize-handle');
    if (!handle) return;
    e.preventDefault();
    e.stopPropagation();
    const colId = handle.dataset.colId;
    const col = columnState.find((c) => c.id === colId);
    if (!col) return;
    resizing = { colId, startX: e.clientX, startWidth: col.width };
    handle.classList.add('resizing');
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  });
  document.addEventListener('mousemove', (e) => {
    if (!resizing) return;
    const col = columnState.find((c) => c.id === resizing.colId);
    if (!col) return;
    const delta = e.clientX - resizing.startX;
    col.width = Math.max(40, Math.round(resizing.startWidth + delta));
    const tpl = gridTemplateColumns(columnState);
    els.resultsList.querySelectorAll('.log-grid').forEach((g) => {
      g.style.gridTemplateColumns = tpl;
    });
  });
  document.addEventListener('mouseup', () => {
    if (!resizing) return;
    document.querySelectorAll('.col-resize-handle.resizing').forEach((x) => x.classList.remove('resizing'));
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    saveColumnState();
    resizing = null;
  });
})();

renderFieldsPanel();

els.userAvatar.addEventListener('click', (e) => {
  e.stopPropagation();
  els.userDropdown.classList.toggle('hidden');
});
document.addEventListener('click', (e) => {
  if (!els.userMenu.contains(e.target)) els.userDropdown.classList.add('hidden');
});

els.userLogout.addEventListener('click', async () => {
  pendingQuery = null;
  els.userDropdown.classList.add('hidden');
  setMsg(els.queryMsg, '清除中…', 'info');
  await fetchJson('/api/login', {
    method: 'POST',
    body: JSON.stringify({ user: '', password: '' }),
  }).catch(() => {});
  showLogin();
  setMsg(els.queryMsg, '');
});

refreshStatus().catch((err) => {
  console.error(err);
  setMsg(els.loginMsg, `無法連接 server：${err.message}`, 'error');
  showLogin();
});

/* =====================================================
   Log Source Manager
   ===================================================== */

let logSourcesData = [];

async function fetchLogSources() {
  try {
    const { body } = await fetchJson('/api/log-sources');
    if (body && Array.isArray(body.data)) {
      logSourcesData = body.data;
      renderLogSourceSelect();
    }
  } catch (e) {
    console.warn('[log-sources] fetch failed', e);
    renderLogSourceSelect(); // show placeholder
  }
}

function renderLogSourceSelect() {
  const sel = els.qSource;
  if (!sel) return;
  const prev = sel.value;
  sel.innerHTML = '';

  if (!logSourcesData.length) {
    // No sources configured — show a hint option
    const opt = document.createElement('option');
    opt.value = '';
    opt.disabled = true;
    opt.selected = true;
    opt.textContent = '⚙ 請先點右側齒輪新增 Log Source';
    sel.appendChild(opt);
    sel.style.color = '#888';
    return;
  }

  sel.style.color = '';
  logSourcesData.forEach((s) => {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = s.label || s.id;
    sel.appendChild(opt);
  });
  // Restore previous selection if still valid
  if (logSourcesData.some((s) => s.id === prev)) sel.value = prev;
}

// Modal refs
const lsModal = document.getElementById('log-source-modal');
const lsTbody = document.getElementById('ls-tbody');
const lsAddBtn = document.getElementById('ls-add-btn');
const lsSaveBtn = document.getElementById('ls-save-btn');
const lsMsg = document.getElementById('ls-msg');
const lsModalClose = document.getElementById('ls-modal-close');
const sourceManageBtn = document.getElementById('source-manage-btn');

function lsSetMsg(text, kind) {
  if (!lsMsg) return;
  if (!text) { lsMsg.className = ''; lsMsg.textContent = ''; return; }
  lsMsg.className = `ls-msg ${kind || 'info'}`;
  lsMsg.textContent = text;
}

function renderLsTable(sources) {
  if (!lsTbody) return;
  lsTbody.innerHTML = '';
  sources.forEach((s, i) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><input type="text" class="ls-id" value="${escapeHtml(s.id)}" placeholder="my-source-id"></td>
      <td><input type="text" class="ls-label" value="${escapeHtml(s.label)}" placeholder="My Source"></td>
      <td><input type="text" class="ls-project" value="${escapeHtml(s.project)}" placeholder="bq-project"></td>
      <td><input type="text" class="ls-dataset" value="${escapeHtml(s.dataset)}" placeholder="dataset"></td>
      <td><input type="text" class="ls-table" value="${escapeHtml(s.table)}" placeholder="table"></td>
      <td><button type="button" class="ls-del-btn" data-idx="${i}">刪除</button></td>
    `;
    lsTbody.appendChild(tr);
  });
  lsTbody.querySelectorAll('.ls-del-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      btn.closest('tr').remove();
      lsSetMsg('');
    });
  });
}

function collectLsRows() {
  if (!lsTbody) return [];
  return Array.from(lsTbody.querySelectorAll('tr')).map((tr) => ({
    id: tr.querySelector('.ls-id').value.trim(),
    label: tr.querySelector('.ls-label').value.trim(),
    project: tr.querySelector('.ls-project').value.trim(),
    dataset: tr.querySelector('.ls-dataset').value.trim(),
    table: tr.querySelector('.ls-table').value.trim(),
  }));
}

function openLsModal() {
  if (!lsModal) return;
  renderLsTable(logSourcesData.map((s) => ({ ...s })));
  lsSetMsg('');
  lsModal.classList.remove('hidden');
}

function closeLsModal() {
  if (!lsModal) return;
  lsModal.classList.add('hidden');
}

if (sourceManageBtn) sourceManageBtn.addEventListener('click', openLsModal);
if (lsModalClose) lsModalClose.addEventListener('click', closeLsModal);
if (lsModal) lsModal.addEventListener('click', (e) => {
  if (e.target === lsModal) closeLsModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && lsModal && !lsModal.classList.contains('hidden')) closeLsModal();
});

if (lsAddBtn) lsAddBtn.addEventListener('click', () => {
  const current = collectLsRows();
  renderLsTable([...current, { id: '', label: '', project: '', dataset: '', table: '' }]);
  lsTbody && lsTbody.querySelector('tr:last-child .ls-id') &&
    lsTbody.querySelector('tr:last-child .ls-id').focus();
});

if (lsSaveBtn) lsSaveBtn.addEventListener('click', async () => {
  const sources = collectLsRows();
  for (const s of sources) {
    if (!s.id || !s.label || !s.project || !s.dataset || !s.table) {
      lsSetMsg('所有欄位都必填（ID、Label、Project、Dataset、Table）', 'error');
      return;
    }
  }
  // Check unique IDs
  const ids = sources.map((s) => s.id);
  if (new Set(ids).size !== ids.length) {
    lsSetMsg('ID 不能重複', 'error');
    return;
  }
  lsSaveBtn.disabled = true;
  lsSetMsg('儲存中…', 'info');
  try {
    const { status, body } = await fetchJson('/api/log-sources', {
      method: 'POST',
      body: JSON.stringify({ sources }),
    });
    if (status === 200 && body && Array.isArray(body.data)) {
      logSourcesData = body.data;
      renderLogSourceSelect();
      lsSetMsg('已儲存！', 'success');
      setTimeout(closeLsModal, 900);
    } else {
      const msg = (body && body.error && body.error.message) || '儲存失敗';
      lsSetMsg(msg, 'error');
    }
  } catch (e) {
    lsSetMsg(`錯誤：${e.message}`, 'error');
  } finally {
    lsSaveBtn.disabled = false;
  }
});

// Load log sources on boot
fetchLogSources();
