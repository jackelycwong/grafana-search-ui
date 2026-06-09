'use strict';

const http = require('http');
const fs = require('fs');
const fsp = require('fs').promises;
const path = require('path');
const { URL } = require('url');

const {
  buildGrafanaConfig,
  resolveConfigPath,
  readJsonFileIfExists,
  writeJsonFile,
  ROOT_DIR,
  GRAFANA_LOG_SOURCES,
} = require('../log-filter.js');
const { runGrafanaQuerySafe } = require('./grafana-query.js');
const { loginGrafana } = require('./grafana-login.js');
const { wrapData, wrapError, ERROR_CODES } = require('./api-schema.js');
const { introspectFields } = require('./schema-introspect.js');
const { groupRowsBy } = require('./aggregate.js');
const { detectPatterns } = require('./patterns.js');

const STATIC_CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const WEB_DIR = path.join(ROOT_DIR, 'web');

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch (err) {
        reject(Object.assign(new Error('invalid JSON body'), { apiCode: ERROR_CODES.BAD_REQUEST }));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

async function serveStatic(req, res, pathname) {
  let filePath;
  if (pathname === '/' || pathname === '') {
    filePath = path.join(WEB_DIR, 'index.html');
  } else {
    const safe = pathname.replace(/^\/+/, '').replace(/\.\.\//g, '');
    filePath = path.join(WEB_DIR, safe);
  }

  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(WEB_DIR)) {
    sendJson(res, 403, wrapError(ERROR_CODES.BAD_REQUEST, 'forbidden path'));
    return;
  }

  try {
    const stat = await fsp.stat(resolved);
    if (!stat.isFile()) {
      sendJson(res, 404, wrapError(ERROR_CODES.BAD_REQUEST, 'not found'));
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': STATIC_CONTENT_TYPES[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
    });
    fs.createReadStream(resolved).pipe(res);
  } catch (err) {
    sendJson(res, 404, wrapError(ERROR_CODES.BAD_REQUEST, `not found: ${pathname}`));
  }
}

function isValidCookieValue(value) {
  if (!value) return false;
  return /^[\x20-\x7E]+$/.test(value);
}

function createSessionStore(initialCookie) {
  let cookie = isValidCookieValue(initialCookie) ? initialCookie : '';
  let expiresAt = null;
  return {
    getCookie() {
      return cookie;
    },
    setCookie(newCookie, newExpiresAt) {
      cookie = newCookie;
      expiresAt = newExpiresAt;
    },
    getExpiresAt() {
      return expiresAt;
    },
    hasCookie() {
      return Boolean(cookie);
    },
  };
}

async function persistCookieToConfig(configPath, savedConfig, cookie) {
  const next = {
    ...savedConfig,
    grafana: {
      ...(savedConfig.grafana || {}),
      cookie,
    },
  };
  await writeJsonFile(configPath, next);
  return next;
}

async function handleLogin({ req, res, store, configPath, savedConfig, grafanaConfig }) {
  let body;
  try {
    body = await readBody(req);
  } catch (err) {
    sendJson(res, 400, wrapError(ERROR_CODES.BAD_REQUEST, err.message));
    return;
  }

  const { user, password, grafanaUrl } = body || {};
  if (!user || !password) {
    sendJson(res, 400, wrapError(ERROR_CODES.BAD_REQUEST, 'user (email 或 username) 與 password 必填'));
    return;
  }

  // Allow the client to override the Grafana URL at login time
  const effectiveUrl = (grafanaUrl && grafanaUrl.trim()) || grafanaConfig.url;
  if (!effectiveUrl) {
    sendJson(res, 400, wrapError(ERROR_CODES.BAD_REQUEST, '請填入 Grafana URL'));
    return;
  }

  try {
    const session = await loginGrafana(effectiveUrl, user, password);
    store.setCookie(session.cookie, session.expiresAt);

    // Persist cookie (and URL if provided) back to config
    const grafanaUpdates = { cookie: session.cookie };
    if (grafanaUrl && grafanaUrl.trim()) {
      grafanaUpdates.url = grafanaUrl.trim();
      grafanaConfig.url = grafanaUrl.trim(); // update in-memory config too
    }
    const next = {
      ...savedConfig,
      grafana: {
        ...(savedConfig.grafana || {}),
        ...grafanaUpdates,
      },
    };
    await writeJsonFile(configPath, next);
    Object.assign(savedConfig, next);

    sendJson(res, 200, wrapData({ ok: true, expiresAt: session.expiresAt }, { source: 'login' }));
  } catch (err) {
    const code = err.apiCode || ERROR_CODES.AUTH_INVALID;
    const status = code === ERROR_CODES.AUTH_INVALID ? 401 : 502;
    sendJson(res, status, wrapError(code, err.message));
  }
}

async function handleQuery({ req, res, store, grafanaConfig, savedConfig }) {
  if (!store.hasCookie() && !grafanaConfig.token) {
    sendJson(res, 401, wrapError(ERROR_CODES.AUTH_EXPIRED, '尚未登入，請先登入'));
    return;
  }

  let body;
  try {
    body = await readBody(req);
  } catch (err) {
    sendJson(res, 400, wrapError(ERROR_CODES.BAD_REQUEST, err.message));
    return;
  }

  const logSources = (savedConfig.logSources && savedConfig.logSources.length)
    ? savedConfig.logSources
    : GRAFANA_LOG_SOURCES;
  const grafana = { ...grafanaConfig, cookie: store.getCookie() || grafanaConfig.cookie };
  const result = await runGrafanaQuerySafe({ ...body, grafana, logSources });

  if (result.status === 401) {
    store.setCookie('', null);
  }
  sendJson(res, result.status, result.body);
}

async function handleSchema({ req, res, store, grafanaConfig, savedConfig }) {
  if (!store.hasCookie() && !grafanaConfig.token) {
    sendJson(res, 401, wrapError(ERROR_CODES.AUTH_EXPIRED, '尚未登入'));
    return;
  }
  let body;
  try { body = await readBody(req); } catch (err) {
    sendJson(res, 400, wrapError(ERROR_CODES.BAD_REQUEST, err.message));
    return;
  }
  const sampleSize = Math.min(Math.max(Number(body.sample_size) || 200, 10), 1000);
  const logSources = (savedConfig.logSources && savedConfig.logSources.length)
    ? savedConfig.logSources : GRAFANA_LOG_SOURCES;
  const grafana = { ...grafanaConfig, cookie: store.getCookie() || grafanaConfig.cookie };
  const result = await runGrafanaQuerySafe({ ...body, grafana, logSources, limit: sampleSize });
  if (result.status === 401) { store.setCookie('', null); }
  if (result.status !== 200) { sendJson(res, result.status, result.body); return; }
  const introspect = introspectFields(result.body.data || []);
  sendJson(res, 200, wrapData(introspect, { source: 'schema', sample_size: sampleSize, took_ms: result.body.meta && result.body.meta.took_ms }));
}

async function handleAggregate({ req, res, store, grafanaConfig, savedConfig }) {
  if (!store.hasCookie() && !grafanaConfig.token) {
    sendJson(res, 401, wrapError(ERROR_CODES.AUTH_EXPIRED, '尚未登入'));
    return;
  }
  let body;
  try { body = await readBody(req); } catch (err) {
    sendJson(res, 400, wrapError(ERROR_CODES.BAD_REQUEST, err.message));
    return;
  }
  const groupBy = Array.isArray(body.group_by) ? body.group_by : (body.group_by ? [body.group_by] : []);
  if (!groupBy.length) {
    sendJson(res, 400, wrapError(ERROR_CODES.BAD_REQUEST, 'group_by 必填，格式 string 或 string[]'));
    return;
  }
  const limitGroups = Math.min(Math.max(Number(body.limit_groups) || 50, 1), 500);
  const sampleSize = Math.min(Math.max(Number(body.sample_size) || 1000, 10), 10000);
  const logSources = (savedConfig.logSources && savedConfig.logSources.length)
    ? savedConfig.logSources : GRAFANA_LOG_SOURCES;
  const grafana = { ...grafanaConfig, cookie: store.getCookie() || grafanaConfig.cookie };
  const result = await runGrafanaQuerySafe({ ...body, grafana, logSources, limit: sampleSize });
  if (result.status === 401) { store.setCookie('', null); }
  if (result.status !== 200) { sendJson(res, result.status, result.body); return; }
  const aggregation = groupRowsBy(result.body.data || [], groupBy, { limitGroups });
  sendJson(res, 200, wrapData(aggregation, { source: 'aggregate', sample_size: sampleSize, group_by: groupBy, took_ms: result.body.meta && result.body.meta.took_ms }));
}

async function handlePatterns({ req, res, store, grafanaConfig, savedConfig }) {
  if (!store.hasCookie() && !grafanaConfig.token) {
    sendJson(res, 401, wrapError(ERROR_CODES.AUTH_EXPIRED, '尚未登入'));
    return;
  }
  let body;
  try { body = await readBody(req); } catch (err) {
    sendJson(res, 400, wrapError(ERROR_CODES.BAD_REQUEST, err.message));
    return;
  }
  const sampleSize = Math.min(Math.max(Number(body.sample_size) || 500, 10), 5000);
  const logSources = (savedConfig.logSources && savedConfig.logSources.length)
    ? savedConfig.logSources : GRAFANA_LOG_SOURCES;
  const grafana = { ...grafanaConfig, cookie: store.getCookie() || grafanaConfig.cookie };
  const result = await runGrafanaQuerySafe({ ...body, grafana, logSources, limit: sampleSize });
  if (result.status === 401) { store.setCookie('', null); }
  if (result.status !== 200) { sendJson(res, result.status, result.body); return; }
  const patterns = detectPatterns(result.body.data || []);
  sendJson(res, 200, wrapData(patterns, { source: 'patterns', sample_size: sampleSize, took_ms: result.body.meta && result.body.meta.took_ms }));
}

async function handleCorrelate({ req, res, store, grafanaConfig, savedConfig }) {
  if (!store.hasCookie() && !grafanaConfig.token) {
    sendJson(res, 401, wrapError(ERROR_CODES.AUTH_EXPIRED, '尚未登入'));
    return;
  }
  let body;
  try { body = await readBody(req); } catch (err) {
    sendJson(res, 400, wrapError(ERROR_CODES.BAD_REQUEST, err.message));
    return;
  }
  const { anchor, key, value, window_seconds, cross_namespace } = body;
  if (!anchor || !key || value == null) {
    sendJson(res, 400, wrapError(ERROR_CODES.BAD_REQUEST, 'anchor (ISO datetime), key, value 必填'));
    return;
  }
  const win = Math.min(Math.max(Number(window_seconds) || 90, 5), 1800);
  const anchorMs = new Date(anchor).getTime();
  if (!Number.isFinite(anchorMs)) {
    sendJson(res, 400, wrapError(ERROR_CODES.BAD_REQUEST, `anchor 無法 parse: ${anchor}`));
    return;
  }
  const logSources = (savedConfig.logSources && savedConfig.logSources.length)
    ? savedConfig.logSources : GRAFANA_LOG_SOURCES;
  const grafana = { ...grafanaConfig, cookie: store.getCookie() || grafanaConfig.cookie };
  const correlateOptions = {
    ...body,
    grafana,
    logSources,
    dataStart: new Date(anchorMs - win * 1000).toISOString(),
    dataEnd: new Date(anchorMs + win * 1000).toISOString(),
    contextOr: `"${String(value)}"`,
    limit: Number(body.limit) || 100,
  };
  if (cross_namespace) {
    correlateOptions.namespace = [];
    correlateOptions.excludeNamespace = [];
  }
  const result = await runGrafanaQuerySafe(correlateOptions);
  if (result.status === 401) { store.setCookie('', null); }
  if (result.status !== 200) { sendJson(res, result.status, result.body); return; }
  sendJson(res, 200, wrapData(result.body.data || [], {
    ...(result.body.meta || {}),
    source: 'correlate',
    anchor,
    key,
    value,
    window_seconds: win,
    cross_namespace: !!cross_namespace,
  }));
}

function handleStatus({ res, store, grafanaConfig }) {
  sendJson(
    res,
    200,
    wrapData(
      {
        hasCookie: store.hasCookie(),
        hasToken: Boolean(grafanaConfig.token),
        cookieExpiresAt: store.getExpiresAt(),
        grafanaUrl: grafanaConfig.url,
      },
      { source: 'status' }
    )
  );
}

function handleGetLogSources({ res, savedConfig }) {
  // Return only what's in config; empty array = "not configured yet"
  const sources = Array.isArray(savedConfig.logSources) ? savedConfig.logSources : [];
  sendJson(res, 200, wrapData(sources, { source: 'log-sources' }));
}

async function handleSaveLogSources({ req, res, configPath, savedConfig }) {
  let body;
  try { body = await readBody(req); } catch (err) {
    sendJson(res, 400, wrapError(ERROR_CODES.BAD_REQUEST, err.message));
    return;
  }
  const sources = body.sources;
  if (!Array.isArray(sources)) {
    sendJson(res, 400, wrapError(ERROR_CODES.BAD_REQUEST, 'sources 必須是陣列'));
    return;
  }
  // Validate each entry
  for (const s of sources) {
    if (!s.id || !s.label || !s.project || !s.dataset || !s.table) {
      sendJson(res, 400, wrapError(ERROR_CODES.BAD_REQUEST, '每個 log source 必填: id, label, project, dataset, table'));
      return;
    }
  }
  const next = { ...savedConfig, logSources: sources };
  await writeJsonFile(configPath, next);
  Object.assign(savedConfig, next);
  sendJson(res, 200, wrapData(sources, { source: 'log-sources' }));
}

async function start(opts = {}) {
  const args = opts.args || {};
  const port = Number(args.port) || Number(process.env.LOG_FILTER_SERVE_PORT) || 3000;

  const configPath = resolveConfigPath(args);
  const savedConfig = await readJsonFileIfExists(configPath);
  const grafanaConfig = buildGrafanaConfig(args, savedConfig);
  const store = createSessionStore(grafanaConfig.cookie);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    try {
      if (req.method === 'POST' && pathname === '/api/login') {
        return await handleLogin({ req, res, store, configPath, savedConfig, grafanaConfig });
      }
      if (req.method === 'POST' && pathname === '/api/query') {
        return await handleQuery({ req, res, store, grafanaConfig, savedConfig });
      }
      if (req.method === 'POST' && pathname === '/api/schema') {
        return await handleSchema({ req, res, store, grafanaConfig, savedConfig });
      }
      if (req.method === 'POST' && pathname === '/api/aggregate') {
        return await handleAggregate({ req, res, store, grafanaConfig, savedConfig });
      }
      if (req.method === 'POST' && pathname === '/api/patterns') {
        return await handlePatterns({ req, res, store, grafanaConfig, savedConfig });
      }
      if (req.method === 'POST' && pathname === '/api/correlate') {
        return await handleCorrelate({ req, res, store, grafanaConfig, savedConfig });
      }
      if (req.method === 'POST' && pathname === '/api/log-sources') {
        return await handleSaveLogSources({ req, res, configPath, savedConfig });
      }
      if (req.method === 'GET' && pathname === '/api/status') {
        return handleStatus({ res, store, grafanaConfig });
      }
      if (req.method === 'GET' && pathname === '/api/log-sources') {
        return handleGetLogSources({ res, savedConfig });
      }
      if (req.method === 'GET') {
        return await serveStatic(req, res, pathname);
      }
      sendJson(res, 404, wrapError(ERROR_CODES.BAD_REQUEST, `no route for ${req.method} ${pathname}`));
    } catch (err) {
      console.error('[server error]', err);
      try {
        sendJson(res, 500, wrapError(ERROR_CODES.INTERNAL_ERROR, err.message || String(err)));
      } catch (_) {
        res.end();
      }
    }
  });

  return new Promise((resolve) => {
    server.listen(port, () => {
      console.log(`log-filter serve listening on http://localhost:${port}`);
      console.log(`  config: ${configPath}`);
      console.log(`  grafana: ${grafanaConfig.url || '(unset)'}`);
      console.log(`  auth: ${store.hasCookie() ? 'cookie' : grafanaConfig.token ? 'token' : 'none — UI 會跳登入表單'}`);
      resolve(server);
    });
  });
}

module.exports = { start };
