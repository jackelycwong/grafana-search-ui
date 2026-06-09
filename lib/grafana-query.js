'use strict';

const crypto = require('crypto');
const {
  buildGrafanaRequest,
  postGrafanaQuery,
  extractGrafanaFrames,
  grafanaFramesToRows,
  parseDateTime,
  parseRange,
  selectContextRecords,
  GRAFANA_LOG_SOURCES,
} = require('../log-filter.js');
const { wrapData, wrapError, ERROR_CODES } = require('./api-schema.js');

function computeRowId(obj) {
  const parts = [
    obj.datetime || obj.timestamp || obj.time || '',
    obj.namespace || '',
    obj.package_name || '',
    obj.message || obj.msg || '',
  ];
  return crypto.createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 16);
}

function isAuthExpiredError(err) {
  if (!err || !err.message) return false;
  return /\(401\)/.test(err.message) || /\(403\)/.test(err.message);
}

function isUpstream5xxError(err) {
  if (!err || !err.message) return false;
  return /\(5\d{2}\)/.test(err.message);
}

function resolveLogSource(logSourceId, sources) {
  const list = (sources && sources.length) ? sources : GRAFANA_LOG_SOURCES;
  if (!logSourceId) return list[0];
  const found = list.find(
    (s) => s.id === logSourceId || s.label === logSourceId
  );
  if (!found) {
    throw Object.assign(new Error(`unknown logSource: ${logSourceId}`), {
      apiCode: ERROR_CODES.BAD_REQUEST,
    });
  }
  return found;
}

function computeFetchWindow({ dataStart, dataEnd, datetime, range }) {
  if (dataStart && dataEnd) {
    return { startAt: parseDateTime(dataStart), endAt: parseDateTime(dataEnd) };
  }
  if (datetime && range) {
    const anchor = parseDateTime(datetime);
    const info = parseRange(range);
    if (info.type === 'time') {
      return {
        startAt: new Date(anchor.getTime() - info.milliseconds),
        endAt: new Date(anchor.getTime() + info.milliseconds),
      };
    }
    const buffer = 30 * 60 * 1000;
    return {
      startAt: new Date(anchor.getTime() - buffer),
      endAt: new Date(anchor.getTime() + buffer),
    };
  }
  throw Object.assign(
    new Error('需要 dataStart+dataEnd 或 datetime+range 來決定查詢時間範圍'),
    { apiCode: ERROR_CODES.BAD_REQUEST }
  );
}

function rowsToObjects(header, rows) {
  return rows.map((row) => {
    const obj = {};
    header.forEach((col, i) => {
      obj[col] = row[i];
    });
    obj._row_id = computeRowId(obj);
    return obj;
  });
}

async function runGrafanaQuery(options) {
  const startedMs = Date.now();
  const {
    grafana,
    project,
    namespace,
    packageName,
    levelName,
    category,
    status,
    excludeProject,
    excludeNamespace,
    excludePackageName,
    excludeLevelName,
    excludeCategory,
    excludeStatus,
    excludeContexts,
    contextOr,
    messageSearch,
    logSourceId,
    datetime,
    range,
    keyword,
    dataStart,
    dataEnd,
    limit,
  } = options;

  const logSource = resolveLogSource(logSourceId, options.logSources);

  const inputs = {
    grafana: {
      ...grafana,
      limit: limit || grafana.limit,
      timeColumn: grafana.timeColumn || 'datetime',
    },
    grafanaQuery: {
      dataStart: dataStart || '',
      dataEnd: dataEnd || '',
      logSourceId: logSource.id,
      logSourceLabel: logSource.label,
      bqProject: logSource.project,
      bqDataset: logSource.dataset,
      bqTable: logSource.table,
      project: project || '',
      namespace: namespace || 'All',
      packageName: packageName || '',
      levelName: levelName || '',
      category: category || '',
      status: status || '',
      excludeProject: excludeProject || [],
      excludeNamespace: excludeNamespace || [],
      excludePackageName: excludePackageName || [],
      excludeLevelName: excludeLevelName || [],
      excludeCategory: excludeCategory || [],
      excludeStatus: excludeStatus || [],
      excludeContexts: excludeContexts || [],
      contextOr: contextOr || '',
      messageSearch: messageSearch || '',
    },
    keyword: keyword || '',
  };

  const { startAt, endAt } = computeFetchWindow({ dataStart, dataEnd, datetime, range });

  const payload = await buildGrafanaRequest(inputs, startAt, endAt);
  const body = await postGrafanaQuery(inputs, payload);
  const frames = extractGrafanaFrames(body);
  const { header, rows } = grafanaFramesToRows(frames);

  const timeColumn = inputs.grafana.timeColumn;
  const timeIdx = header.indexOf(timeColumn);
  let filteredRows = rows;
  let timeMatchedCount = rows.length;

  if (datetime && range) {
    const anchor = parseDateTime(datetime);
    const info = parseRange(range);
    const records = rows.map((row) => ({
      row,
      datetime: timeIdx >= 0 ? new Date(row[timeIdx]) : null,
      sourceFile: '',
    }));
    const selected = selectContextRecords(records, anchor, info);
    filteredRows = selected.map((r) => r.row);
    timeMatchedCount = filteredRows.length;
  }

  const data = rowsToObjects(header, filteredRows);

  if (data.length > 0 && timeIdx >= 0) {
    const firstRaw = rows[0][timeIdx];
    const firstParsed = new Date(firstRaw);
    const parsedIso = Number.isNaN(firstParsed.getTime()) ? '(invalid)' : firstParsed.toISOString();
    const parsedLocal = Number.isNaN(firstParsed.getTime()) ? '(invalid)' : firstParsed.toString();
    console.log(
      `[grafana-query] first row ${timeColumn}: raw=${JSON.stringify(firstRaw)} parsed=${parsedIso} localStr=${parsedLocal}`
    );
  }

  return wrapData(data, {
    total: data.length,
    fetched_total: rows.length,
    query: {
      project: inputs.grafanaQuery.project,
      namespace: inputs.grafanaQuery.namespace,
      packageName: inputs.grafanaQuery.packageName,
      levelName: inputs.grafanaQuery.levelName,
      category: inputs.grafanaQuery.category,
      status: inputs.grafanaQuery.status,
      excludeProject: inputs.grafanaQuery.excludeProject,
      excludeNamespace: inputs.grafanaQuery.excludeNamespace,
      excludePackageName: inputs.grafanaQuery.excludePackageName,
      excludeLevelName: inputs.grafanaQuery.excludeLevelName,
      excludeCategory: inputs.grafanaQuery.excludeCategory,
      excludeStatus: inputs.grafanaQuery.excludeStatus,
      excludeContexts: inputs.grafanaQuery.excludeContexts,
      contextOr: inputs.grafanaQuery.contextOr,
      messageSearch: inputs.grafanaQuery.messageSearch,
      logSourceId: logSource.id,
      datetime: datetime || null,
      range: range || null,
      dataStart: dataStart || startAt.toISOString(),
      dataEnd: dataEnd || endAt.toISOString(),
      keyword: keyword || null,
    },
    window: {
      start: startAt.toISOString(),
      end: endAt.toISOString(),
    },
    timeMatchedCount,
    took_ms: Date.now() - startedMs,
    source: 'grafana',
  });
}

async function runGrafanaQuerySafe(options) {
  try {
    const result = await runGrafanaQuery(options);
    return { status: 200, body: result };
  } catch (err) {
    if (isAuthExpiredError(err)) {
      return {
        status: 401,
        body: wrapError(ERROR_CODES.AUTH_EXPIRED, 'Grafana 認證已過期，請重新登入'),
      };
    }
    if (isUpstream5xxError(err)) {
      return {
        status: 502,
        body: wrapError(ERROR_CODES.UPSTREAM_5XX, err.message),
      };
    }
    if (err.apiCode === ERROR_CODES.BAD_REQUEST) {
      return {
        status: 400,
        body: wrapError(ERROR_CODES.BAD_REQUEST, err.message),
      };
    }
    return {
      status: 500,
      body: wrapError(ERROR_CODES.INTERNAL_ERROR, err.message || String(err)),
    };
  }
}

module.exports = { runGrafanaQuery, runGrafanaQuerySafe };
