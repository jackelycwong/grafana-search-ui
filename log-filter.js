#!/usr/bin/env node

const fs = require('fs').promises;
const http = require('http');
const https = require('https');
const path = require('path');
const readline = require('readline');

const ROOT_DIR = __dirname;
const DEFAULT_LOGS_DIR = path.join(ROOT_DIR, 'logs');
const DEFAULT_OUTPUT_DIR = path.join(ROOT_DIR, 'filtered-logs');
const DEFAULT_CONFIG_PATH = path.join(ROOT_DIR, 'log-filter.config.json');
const DEFAULT_GRAFANA_REQUEST_FILE = 'grafana-request.example.json';
const DEFAULT_GRAFANA_DATASOURCE_TYPE = 'grafana-bigquery-datasource';
const DEFAULT_GRAFANA_LIMIT = null;
const GRAFANA_LOG_SOURCES = [
  {
    id: 'bigquery-logs-ids',
    label: 'bigquery--preprod-logs',
    project: 'your',
    dataset: 'preprod_logs',
    table: 'log',
  }
];

function parseArgs(argv) {
  const args = {};

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (!arg.startsWith('--')) {
      continue;
    }

    const [rawKey, inlineValue] = arg.slice(2).split('=', 2);
    const key = rawKey.trim();
    const nextValue = argv[i + 1];

    if (inlineValue !== undefined) {
      args[key] = inlineValue;
    } else if (nextValue !== undefined && !nextValue.startsWith('--')) {
      args[key] = nextValue;
      i += 1;
    } else {
      args[key] = true;
    }
  }

  return args;
}

function printHelp() {
  console.log(`
Log CSV 過濾與查詢工具

用法:
  node log-filter.js
  node log-filter.js --datetime "2026-05-08 14:40" --range 10m --keyword redis
  node log-filter.js --source grafana --datetime "2026-05-08 14:40" --range 10m --keyword redis --grafana-sql-file query.sql
  node log-filter.js --source grafana --datetime "2026-05-08 14:40" --range 10m --keyword redis --grafana-request-file grafana-request.json

參數:
  --datetime  問題發生日期時間，例如 "2026-05-08 14:40" 或 "2026-05-08 14:40:00"；留空則不限制時間
  --range     上下文預抓範圍，例如 10m、2h、10；不輸入時間單位則為資料筆數
  --keyword   行為關鍵字，可輸入多個字詞，例如 "redis ENOTFOUND"
  --source    log 來源: csv 或 grafana，預設 csv
  --logs-dir  logs CSV 資料夾，預設 ./logs
  --out-dir   輸出資料夾，預設 ./filtered-logs
  --output-name  輸出檔名前綴；留空則使用預設命名
  --config    設定檔路徑，預設 ./log-filter.config.json

Grafana BigQuery 參數（也可用同名環境變數）:
  --grafana-url             Grafana 網址，或 GRAFANA_URL
  --grafana-token           Grafana service account token，或 GRAFANA_TOKEN
  --grafana-cookie          Grafana 瀏覽器 cookie，或 GRAFANA_COOKIE
  --grafana-datasource-uid  BigQuery datasource UID，或 GRAFANA_DATASOURCE_UID
  --grafana-request-file    從 DevTools 複製出的 /api/ds/query payload template，或 GRAFANA_REQUEST_FILE
  --grafana-request         直接傳入 /api/ds/query payload JSON，或 GRAFANA_REQUEST
  --grafana-sql-file        SQL template 檔案，或 GRAFANA_BIGQUERY_SQL_FILE
  --grafana-sql             直接傳入 SQL template，或 GRAFANA_BIGQUERY_SQL
  --grafana-location        BigQuery location，或 GRAFANA_BIGQUERY_LOCATION
  --grafana-limit           template 可用的 {{limit}}；未提供時會在查詢流程中詢問
  --grafana-time-column     時間欄位名稱，預設 datetime

Grafana 查詢條件:
  --data-start     資料來源開始時間，例如 "2026-05-14 10:00"
  --data-end       資料來源結束時間，例如 "2026-05-14 10:30"
  --grafana-log-source  Grafana log 來源: bigQuery-preprod-logs 或 bigquery-logs
  --namespace      namespace，預設 All
  --package-name   package_name，例如 cron-ap
  --context-or     context_or 查詢關鍵字

SQL / request template 可使用:
  {{start}}, {{end}}, {{start_iso}}, {{end_iso}}, {{keyword}}, {{keyword_sql}}, {{limit}}
  {{namespace_sql}}, {{package_name_sql}}, {{context_or_sql}}
  {{bq_project}}, {{bq_dataset}}, {{bq_table}}
`);
}

function hasArg(args, name) {
  return Object.prototype.hasOwnProperty.call(args, name);
}

function createPrompter() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return {
    ask: (question) => new Promise((resolve) => rl.question(question, resolve)),
    close: () => rl.close(),
  };
}

async function readJsonFileIfExists(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') {
      return {};
    }

    throw error;
  }
}

async function writeJsonFile(filePath, value) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function pickValue(...values) {
  const found = values.find((value) => value !== undefined && value !== null && String(value).trim() !== '');

  return found === undefined || found === null ? '' : String(found).trim();
}

function parsePositiveInteger(value, label) {
  const normalized = String(value == null ? '' : value).trim();
  const number = Number(normalized);

  if (!/^\d+$/.test(normalized) || !Number.isSafeInteger(number) || number <= 0) {
    throw new Error(`${label} 必須是正整數`);
  }

  return number;
}

function resolveConfigPath(args) {
  return path.resolve(ROOT_DIR, args.config || process.env.LOG_FILTER_CONFIG || DEFAULT_CONFIG_PATH);
}

function buildGrafanaConfig(args, savedConfig = {}) {
  const saved = savedConfig.grafana || {};

  return {
    url: pickValue(args['grafana-url'], process.env.GRAFANA_URL, saved.url),
    token: pickValue(args['grafana-token'], process.env.GRAFANA_TOKEN, saved.token),
    cookie: pickValue(args['grafana-cookie'], process.env.GRAFANA_COOKIE, saved.cookie),
    datasourceUid: pickValue(args['grafana-datasource-uid'], process.env.GRAFANA_DATASOURCE_UID, saved.datasourceUid),
    datasourceType: pickValue(args['grafana-datasource-type'], process.env.GRAFANA_DATASOURCE_TYPE, saved.datasourceType, DEFAULT_GRAFANA_DATASOURCE_TYPE),
    request: pickValue(args['grafana-request'], process.env.GRAFANA_REQUEST, saved.request),
    requestFile: pickValue(args['grafana-request-file'], process.env.GRAFANA_REQUEST_FILE, saved.requestFile, DEFAULT_GRAFANA_REQUEST_FILE),
    sql: pickValue(args['grafana-sql'], process.env.GRAFANA_BIGQUERY_SQL, saved.sql),
    sqlFile: pickValue(args['grafana-sql-file'], process.env.GRAFANA_BIGQUERY_SQL_FILE, saved.sqlFile),
    location: pickValue(args['grafana-location'], process.env.GRAFANA_BIGQUERY_LOCATION, saved.location),
    orgId: pickValue(args['grafana-org-id'], process.env.GRAFANA_ORG_ID, saved.orgId, '1'),
    limit: pickValue(args['grafana-limit'], process.env.GRAFANA_BIGQUERY_LIMIT, saved.limit, DEFAULT_GRAFANA_LIMIT),
    timeColumn: pickValue(args['grafana-time-column'], process.env.GRAFANA_TIME_COLUMN, saved.timeColumn, 'datetime'),
  };
}

async function promptRequired(ask, label, currentValue = '') {
  if (currentValue) {
    return currentValue;
  }

  let value = '';

  while (!value) {
    value = String(await ask(`${label}: `)).trim();
  }

  return value;
}

async function promptWithDefault(ask, label, defaultValue = '') {
  const suffix = defaultValue ? `（預設 ${defaultValue}）` : '';
  const value = String(await ask(`${label}${suffix}: `)).trim();

  return value || defaultValue;
}

async function promptOutputName(args) {
  if (hasArg(args, 'output-name')) {
    return String(args['output-name']).trim();
  }

  const { ask, close } = createPrompter();

  try {
    return String(await ask('本次查詢輸出檔名前綴（留空使用預設命名）: ')).trim();
  } finally {
    close();
  }
}

function resolveGrafanaLogSource(value) {
  const normalized = String(value || '').trim();

  if (!normalized) {
    return null;
  }

  const byId = GRAFANA_LOG_SOURCES.find((source) => source.id === normalized || source.label === normalized);

  if (byId) {
    return byId;
  }

  const index = Number(normalized);

  if (Number.isInteger(index) && index >= 1 && index <= GRAFANA_LOG_SOURCES.length) {
    return GRAFANA_LOG_SOURCES[index - 1];
  }

  throw new Error(`不支援的 Grafana log 來源: ${value}`);
}

async function promptGrafanaLogSource(ask, currentValue = '') {
  const current = resolveGrafanaLogSource(currentValue);

  if (current) {
    return current;
  }

  console.log('請選擇 Grafana log 來源:');
  GRAFANA_LOG_SOURCES.forEach((source, index) => {
    console.log(`  ${index + 1}. ${source.label}`);
  });

  while (true) {
    const answer = String(await ask('請輸入選項編號: ')).trim();

    try {
      return resolveGrafanaLogSource(answer);
    } catch (error) {
      console.log('選項不正確，請重新輸入。');
    }
  }
}

async function promptOriginalFilterInputs(args) {
  const { ask, close } = createPrompter();

  try {
    const datetime = hasArg(args, 'datetime')
      ? args.datetime
      : await ask('問題發生日期時間（例如 2026-05-08 14:40；留空則不限制時間）: ');
    const shouldAskRange = String(datetime).trim() !== '';
    const range = shouldAskRange
      ? (hasArg(args, 'range') ? args.range : await ask('上下文預抓範圍（例如 10m、2h、10；不輸入時間單位則為資料筆數）: '))
      : '';
    const keyword = hasArg(args, 'keyword') ? args.keyword : await ask('行為關鍵字: ');

    return {
      datetime: String(datetime).trim(),
      range: String(range).trim(),
      keyword: String(keyword).trim(),
    };
  } finally {
    close();
  }
}

async function promptGrafanaInputs(args) {
  const configPath = resolveConfigPath(args);
  const savedConfig = await readJsonFileIfExists(configPath);
  const grafana = buildGrafanaConfig(args, savedConfig);
  const { ask, close } = createPrompter();

  try {
    grafana.url = await promptRequired(ask, 'Grafana URL', grafana.url);

    if (!grafana.token && !grafana.cookie) {
      grafana.token = String(await ask('Grafana service account token（可留空改用 cookie）: ')).trim();

      if (!grafana.token) {
        grafana.cookie = await promptRequired(ask, 'Grafana cookie（例如 grafana_session=...）', grafana.cookie);
      }
    }

    if (!grafana.request && !grafana.requestFile && !grafana.sql && !grafana.sqlFile) {
      grafana.requestFile = await promptWithDefault(ask, 'Grafana request template 檔案', DEFAULT_GRAFANA_REQUEST_FILE);
    }

    grafana.datasourceType = grafana.datasourceType || DEFAULT_GRAFANA_DATASOURCE_TYPE;
    grafana.orgId = grafana.orgId || '1';
    grafana.timeColumn = grafana.timeColumn || 'datetime';

    const dataStart = hasArg(args, 'data-start')
      ? args['data-start']
      : await promptRequired(ask, '資料來源開始時間（例如 2026-05-14 10:00）');
    const dataEnd = hasArg(args, 'data-end')
      ? args['data-end']
      : await promptRequired(ask, '資料來源結束時間（例如 2026-05-14 10:30）');
    const limitInput = hasArg(args, 'grafana-limit')
      ? args['grafana-limit']
      : await promptWithDefault(ask, '資料筆數 limit', grafana.limit ? String(grafana.limit) : '');
    grafana.limit = parsePositiveInteger(limitInput, '資料筆數 limit');
    const logSource = await promptGrafanaLogSource(ask, args['grafana-log-source']);
    const namespace = hasArg(args, 'namespace')
      ? args.namespace
      : await promptWithDefault(ask, 'namespace', 'All');
    const packageName = hasArg(args, 'package-name')
      ? args['package-name']
      : await promptRequired(ask, 'package_name');
    const contextOr = hasArg(args, 'context-or')
      ? args['context-or']
      : await ask('查詢關鍵字 context_or（可留空）: ');
    const shouldSave = !args['no-save-config']
      && String(await promptWithDefault(ask, `是否儲存 Grafana 設定到 ${path.relative(ROOT_DIR, configPath)}`, 'Y')).toLowerCase() !== 'n';

    if (shouldSave) {
      await writeJsonFile(configPath, {
        ...savedConfig,
        grafana,
      });
      console.log(`已更新設定檔: ${configPath}`);
    }

    return {
      configPath,
      grafana,
      grafanaQuery: {
        dataStart: String(dataStart).trim(),
        dataEnd: String(dataEnd).trim(),
        logSourceId: logSource.id,
        logSourceLabel: logSource.label,
        bqProject: logSource.project,
        bqDataset: logSource.dataset,
        bqTable: logSource.table,
        namespace: String(namespace).trim() || 'All',
        packageName: String(packageName).trim(),
        contextOr: String(contextOr).trim(),
      },
    };
  } finally {
    close();
  }
}

function parseDateTime(value) {
  if (value instanceof Date) {
    return value;
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value > 100000000000000) {
      return new Date(Math.floor(value / 1000000));
    }

    if (value > 100000000000) {
      return new Date(value);
    }

    return new Date(value * 1000);
  }

  const normalized = String(value).trim().replace('T', ' ');

  if (/^\d+$/.test(normalized)) {
    return parseDateTime(Number(normalized));
  }

  const match = normalized.match(
    /^(\d{4})-(\d{2})-(\d{2})[ ]+(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/
  );

  if (!match) {
    const parsed = new Date(value);

    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }

    throw new Error(`日期時間格式不正確: ${value}`);
  }

  const [, year, month, day, hour, minute, second = '0', millisecond = '0'] = match;
  const date = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
    Number(millisecond.padEnd(3, '0'))
  );

  if (Number.isNaN(date.getTime())) {
    throw new Error(`無法解析日期時間: ${value}`);
  }

  return date;
}

function parseRange(value) {
  const normalized = value.trim().toLowerCase();
  const countMatch = normalized.match(/^(\d+)\s*(?:筆|rows?)?$/);

  if (countMatch) {
    return {
      type: 'count',
      count: Number(countMatch[1]),
    };
  }

  const timeMatch = normalized.match(/^(\d+(?:\.\d+)?)([mh])$/);

  if (!timeMatch) {
    throw new Error(`上下文範圍格式不正確: ${value}，請使用例如 10m、2h 或 10；不輸入時間單位則為資料筆數`);
  }

  const amount = Number(timeMatch[1]);
  const unit = timeMatch[2];
  const minutes = unit === 'h' ? amount * 60 : amount;

  return {
    type: 'time',
    milliseconds: minutes * 60 * 1000,
  };
}

function parseCsv(content) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < content.length; i += 1) {
    const char = content[i];
    const nextChar = content[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        field += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === ',' && !inQuotes) {
      row.push(field);
      field = '';
      continue;
    }

    if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && nextChar === '\n') {
        i += 1;
      }

      row.push(field);

      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }

      row = [];
      field = '';
      continue;
    }

    field += char;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

function stringifyCsvValue(value) {
  const text = value == null ? '' : String(value);

  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }

  return text;
}

function stringifyCsv(rows) {
  return rows
    .map((row) => row.map(stringifyCsvValue).join(','))
    .join('\n');
}

function normalizeHeaderCell(cell) {
  return String(cell || '').replace(/^\uFEFF/, '').trim();
}

async function readCsvLogs(logsDir) {
  const dirEntries = await fs.readdir(logsDir, { withFileTypes: true });
  const csvFiles = dirEntries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.csv'))
    .map((entry) => path.join(logsDir, entry.name))
    .sort();

  if (csvFiles.length === 0) {
    throw new Error(`找不到 CSV log 檔案: ${logsDir}`);
  }

  const records = [];
  let header = null;

  for (const filePath of csvFiles) {
    const content = await fs.readFile(filePath, 'utf8');
    const rows = parseCsv(content);

    if (rows.length === 0) {
      continue;
    }

    const fileHeader = rows[0].map(normalizeHeaderCell);
    const datetimeIndex = fileHeader.indexOf('datetime');

    if (datetimeIndex === -1) {
      console.warn(`略過沒有 datetime 欄位的檔案: ${path.basename(filePath)}`);
      continue;
    }

    if (!header) {
      header = fileHeader;
    }

    for (const row of rows.slice(1)) {
      const datetime = parseDateTime(row[datetimeIndex] || '');
      records.push({
        row,
        datetime,
        sourceFile: path.basename(filePath),
      });
    }
  }

  return { header, records, csvFiles };
}

function normalizeGrafanaUrl(url) {
  return url.replace(/\/+$/g, '');
}

function escapeSqlString(value) {
  return String(value || '').replace(/'/g, "''");
}

function normalizeFilterList(value) {
  if (Array.isArray(value)) {
    return value
      .map((v) => String(v == null ? '' : v).trim())
      .filter((v) => v && v !== 'All');
  }
  if (value == null) return [];
  const s = String(value).trim();
  if (!s || s === 'All') return [];
  return [s];
}

function buildSqlInList(values) {
  if (!values || !values.length) return "''";
  return values.map((v) => `'${escapeSqlString(v)}'`).join(',');
}

function resolveSqlTemplate(template, context) {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
    if (Object.prototype.hasOwnProperty.call(context, key)) {
      return context[key];
    }

    return match;
  });
}

function buildTemplateContext(inputs, startAt, endAt) {
  const startIso = startAt.toISOString();
  const endIso = endAt.toISOString();
  const grafanaQuery = inputs.grafanaQuery || {};
  const keyword = grafanaQuery.contextOr || inputs.keyword || '';
  const namespaceRaw = grafanaQuery.namespace;
  const packageNameRaw = grafanaQuery.packageName;
  const projectRaw = grafanaQuery.project;
  const namespaceList = normalizeFilterList(namespaceRaw);
  const packageNameList = normalizeFilterList(packageNameRaw);
  const projectList = normalizeFilterList(projectRaw);
  const namespace = namespaceList.length ? namespaceList.join(',') : 'All';
  const packageName = packageNameList.join(',');
  const project = projectList.join(',');
  const levelNameRaw = grafanaQuery.levelName;
  const categoryRaw = grafanaQuery.category;
  const statusRaw = grafanaQuery.status;
  const levelNameList = normalizeFilterList(levelNameRaw);
  const categoryList = normalizeFilterList(categoryRaw);
  const statusList = normalizeFilterList(statusRaw);
  const excludeProjectList = normalizeFilterList(grafanaQuery.excludeProject);
  const excludeNamespaceList = normalizeFilterList(grafanaQuery.excludeNamespace);
  const excludePackageNameList = normalizeFilterList(grafanaQuery.excludePackageName);
  const excludeLevelNameList = normalizeFilterList(grafanaQuery.excludeLevelName);
  const excludeCategoryList = normalizeFilterList(grafanaQuery.excludeCategory);
  const excludeStatusList = normalizeFilterList(grafanaQuery.excludeStatus);
  const excludeContexts = Array.isArray(grafanaQuery.excludeContexts) ? grafanaQuery.excludeContexts.filter(Boolean) : [];
  const contextOr = grafanaQuery.contextOr || '';
  const messageSearch = grafanaQuery.messageSearch || '';
  const bqProject = grafanaQuery.bqProject || 'monitor';
  const bqDataset = grafanaQuery.bqDataset || 'preprod_logs';
  const bqTable = grafanaQuery.bqTable || 'log';

  return {
    start: startIso,
    end: endIso,
    start_iso: startIso,
    end_iso: endIso,
    start_ms: String(startAt.getTime()),
    end_ms: String(endAt.getTime()),
    start_unix: String(Math.floor(startAt.getTime() / 1000)),
    end_unix: String(Math.floor(endAt.getTime() / 1000)),
    keyword,
    keyword_sql: escapeSqlString(keyword),
    namespace,
    namespace_sql: escapeSqlString(namespaceList[0] || ''),
    namespace_sql_list: buildSqlInList(namespaceList),
    namespace_filter: namespaceList.length ? 'true' : 'false',
    package_name: packageName,
    package_name_sql: escapeSqlString(packageNameList[0] || ''),
    package_name_sql_list: buildSqlInList(packageNameList),
    package_name_filter: packageNameList.length ? 'true' : 'false',
    project: project,
    project_sql_list: buildSqlInList(projectList),
    project_filter: projectList.length ? 'true' : 'false',
    level_name: levelNameList.join(','),
    level_name_sql_list: buildSqlInList(levelNameList),
    level_name_filter: levelNameList.length ? 'true' : 'false',
    category: categoryList.join(','),
    category_sql_list: buildSqlInList(categoryList),
    category_filter: categoryList.length ? 'true' : 'false',
    status: statusList.join(','),
    status_sql_list: buildSqlInList(statusList),
    status_filter: statusList.length ? 'true' : 'false',
    exclude_project_sql_list: buildSqlInList(excludeProjectList),
    exclude_project_filter: excludeProjectList.length ? 'true' : 'false',
    exclude_namespace_sql_list: buildSqlInList(excludeNamespaceList),
    exclude_namespace_filter: excludeNamespaceList.length ? 'true' : 'false',
    exclude_package_name_sql_list: buildSqlInList(excludePackageNameList),
    exclude_package_name_filter: excludePackageNameList.length ? 'true' : 'false',
    exclude_level_name_sql_list: buildSqlInList(excludeLevelNameList),
    exclude_level_name_filter: excludeLevelNameList.length ? 'true' : 'false',
    exclude_category_sql_list: buildSqlInList(excludeCategoryList),
    exclude_category_filter: excludeCategoryList.length ? 'true' : 'false',
    exclude_status_sql_list: buildSqlInList(excludeStatusList),
    exclude_status_filter: excludeStatusList.length ? 'true' : 'false',
    exclude_context_search_sql: escapeSqlString(excludeContexts.join(' OR ')),
    exclude_context_filter: excludeContexts.length ? 'true' : 'false',
    context_or: contextOr,
    context_or_sql: escapeSqlString(contextOr),
    message_search: messageSearch,
    message_search_sql: escapeSqlString(messageSearch),
    bq_project: bqProject,
    bq_dataset: bqDataset,
    bq_table: bqTable,
    limit: String(inputs.grafana.limit),
  };
}

function resolveTemplateValue(value, context) {
  if (typeof value === 'string') {
    return resolveSqlTemplate(value, context);
  }

  if (Array.isArray(value)) {
    return value.map((item) => resolveTemplateValue(item, context));
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, resolveTemplateValue(item, context)])
    );
  }

  return value;
}

async function readGrafanaSql(grafana) {
  if (grafana.sql) {
    return grafana.sql;
  }

  if (grafana.sqlFile) {
    const sqlPath = path.resolve(ROOT_DIR, grafana.sqlFile);
    return fs.readFile(sqlPath, 'utf8');
  }

  throw new Error('使用 --source grafana 時，請提供 --grafana-sql-file 或 --grafana-sql');
}

function buildGrafanaSql(template, inputs, startAt, endAt) {
  return resolveSqlTemplate(template, buildTemplateContext(inputs, startAt, endAt));
}

async function readGrafanaRequest(grafana) {
  if (grafana.request) {
    return JSON.parse(grafana.request);
  }

  if (grafana.requestFile) {
    const requestPath = path.resolve(ROOT_DIR, grafana.requestFile);
    return JSON.parse(await fs.readFile(requestPath, 'utf8'));
  }

  return null;
}

function inferDatasourceUid(requestPayload) {
  const query = Array.isArray(requestPayload.queries) ? requestPayload.queries[0] : null;

  return query && query.datasource && query.datasource.uid ? query.datasource.uid : '';
}

function buildGrafanaRequestPayload(inputs, startAt, endAt, sql) {
  const { grafana } = inputs;
  const query = {
    refId: 'A',
    datasource: {
      type: grafana.datasourceType || DEFAULT_GRAFANA_DATASOURCE_TYPE,
      uid: grafana.datasourceUid,
    },
    rawSql: sql,
    rawQuery: true,
    format: 1,
    maxDataPoints: grafana.limit || DEFAULT_GRAFANA_LIMIT,
  };

  if (grafana.location) {
    query.connectionArgs = { location: grafana.location };
    query.location = grafana.location;
  }

  return {
    from: String(startAt.getTime()),
    to: String(endAt.getTime()),
    range: {
      from: startAt.toISOString(),
      to: endAt.toISOString(),
      raw: {
        from: startAt.toISOString(),
        to: endAt.toISOString(),
      },
    },
    queries: [query],
  };
}

function finalizeGrafanaRequestPayload(requestPayload, inputs, startAt, endAt) {
  const payload = resolveTemplateValue(
    requestPayload,
    buildTemplateContext(inputs, startAt, endAt)
  );

  payload.from = String(startAt.getTime());
  payload.to = String(endAt.getTime());
  payload.range = {
    ...(payload.range || {}),
    from: startAt.toISOString(),
    to: endAt.toISOString(),
    raw: {
      ...((payload.range && payload.range.raw) || {}),
      from: startAt.toISOString(),
      to: endAt.toISOString(),
    },
  };

  if (Array.isArray(payload.queries)) {
    payload.queries = payload.queries.map((query) => ({
      ...query,
      maxDataPoints: inputs.grafana.limit || query.maxDataPoints || DEFAULT_GRAFANA_LIMIT,
    }));
  }

  return payload;
}

async function buildGrafanaRequest(inputs, startAt, endAt) {
  const requestTemplate = await readGrafanaRequest(inputs.grafana);

  if (requestTemplate) {
    return finalizeGrafanaRequestPayload(requestTemplate, inputs, startAt, endAt);
  }

  const template = await readGrafanaSql(inputs.grafana);
  const sql = buildGrafanaSql(template, inputs, startAt, endAt);

  if (!inputs.grafana.datasourceUid) {
    throw new Error('使用 --grafana-sql-file 或 --grafana-sql 時，請提供 --grafana-datasource-uid');
  }

  return buildGrafanaRequestPayload(inputs, startAt, endAt, sql);
}

function requestJson(url, options = {}) {
  return new Promise((resolve, reject) => {
    const endpoint = url instanceof URL ? url : new URL(url);
    const body = options.body || '';
    const headers = {
      ...(options.headers || {}),
      'Content-Length': Buffer.byteLength(body),
    };
    const transport = endpoint.protocol === 'https:' ? https : http;
    const request = transport.request(
      endpoint,
      {
        method: options.method || 'GET',
        headers,
      },
      (response) => {
        const chunks = [];

        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          resolve({
            ok: response.statusCode >= 200 && response.statusCode < 300,
            status: response.statusCode,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );

    request.on('error', reject);
    request.setTimeout(options.timeoutMs || 120000, () => {
      request.destroy(new Error('Grafana 查詢逾時'));
    });

    if (body) {
      request.write(body);
    }

    request.end();
  });
}

function startLoadingIndicator(message) {
  const frames = ['-', '\\', '|', '/'];
  const startedAt = Date.now();
  let frameIndex = 0;

  process.stdout.write(`${message} ${frames[frameIndex]} 0s`);

  const timer = setInterval(() => {
    frameIndex = (frameIndex + 1) % frames.length;
    const elapsedSeconds = Math.floor((Date.now() - startedAt) / 1000);
    process.stdout.write(`\r${message} ${frames[frameIndex]} ${elapsedSeconds}s`);
  }, 250);

  return {
    stop(finalMessage) {
      clearInterval(timer);
      process.stdout.write(`\r${finalMessage || message} ${Math.floor((Date.now() - startedAt) / 1000)}s\n`);
    },
  };
}

async function postGrafanaQuery(inputs, requestPayload) {
  const { grafana } = inputs;

  if (!grafana.url || (!grafana.token && !grafana.cookie)) {
    throw new Error('使用 --source grafana 時，請設定 Grafana URL，並提供 token 或 cookie');
  }

  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };

  if (grafana.token) {
    headers.Authorization = `Bearer ${grafana.token}`;
  }

  if (grafana.cookie) {
    headers.Cookie = grafana.cookie;
  }

  if (grafana.orgId) {
    headers['X-Grafana-Org-Id'] = grafana.orgId;
  }

  const datasourceUid = grafana.datasourceUid || inferDatasourceUid(requestPayload);

  if (datasourceUid) {
    headers['X-Datasource-Uid'] = datasourceUid;
  }

  const endpoint = new URL(`${normalizeGrafanaUrl(grafana.url)}/api/ds/query`);
  endpoint.searchParams.set('ds_type', grafana.datasourceType || DEFAULT_GRAFANA_DATASOURCE_TYPE);

  const loading = startLoadingIndicator('等待 Grafana / BigQuery 回傳資料中...');
  let response;

  try {
    response = await requestJson(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(requestPayload),
    });
    loading.stop('Grafana 已回傳資料，處理回應中...');
  } catch (error) {
    loading.stop('Grafana 查詢中斷');
    throw error;
  }

  const bodyText = response.text;
  let body;

  try {
    body = bodyText ? JSON.parse(bodyText) : {};
  } catch (error) {
    throw new Error(`Grafana 回傳非 JSON 內容: ${bodyText.slice(0, 300)}`);
  }

  if (!response.ok) {
    const message = body.message || body.error || bodyText.slice(0, 300);
    throw new Error(`Grafana 查詢失敗 (${response.status}): ${message}`);
  }

  return body;
}

function formatGrafanaValue(value) {
  if (value == null) {
    return '';
  }

  if (value instanceof Date) {
    return formatDisplayDateTime(value);
  }

  if (typeof value === 'object') {
    return JSON.stringify(value);
  }

  return String(value);
}

function grafanaFramesToRows(frames) {
  const objects = [];
  const header = [];
  const headerSet = new Set();

  for (const frame of frames) {
    const fields = (frame.schema && frame.schema.fields) || [];
    const values = (frame.data && frame.data.values) || [];
    const names = fields.map((field, index) => normalizeHeaderCell(field.name || `field_${index + 1}`));

    names.forEach((name) => {
      if (!headerSet.has(name)) {
        headerSet.add(name);
        header.push(name);
      }
    });

    const rowCount = values.reduce((max, column) => Math.max(max, Array.isArray(column) ? column.length : 0), 0);

    for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
      const item = {};

      names.forEach((name, columnIndex) => {
        const columnValues = values[columnIndex] || [];
        item[name] = formatGrafanaValue(columnValues[rowIndex]);
      });

      objects.push(item);
    }
  }

  return {
    header,
    rows: objects.map((item) => header.map((column) => item[column] || '')),
  };
}

function extractGrafanaFrames(responseBody) {
  const results = responseBody.results || {};
  const result = results.A || results[Object.keys(results)[0]];

  if (!result) {
    throw new Error('Grafana 回傳內容沒有 results');
  }

  if (result.error) {
    throw new Error(`Grafana 查詢錯誤: ${result.error}`);
  }

  if (!Array.isArray(result.frames)) {
    throw new Error('Grafana 回傳內容沒有 frames');
  }

  return result.frames;
}

async function readGrafanaLogs(inputs, startAt, endAt) {
  console.log(`查詢 Grafana BigQuery: ${startAt.toLocaleString()} ~ ${endAt.toLocaleString()}`);
  const requestPayload = await buildGrafanaRequest(inputs, startAt, endAt);
  const responseBody = await postGrafanaQuery(inputs, requestPayload);
  const frames = extractGrafanaFrames(responseBody);
  const { header: rawHeader, rows } = grafanaFramesToRows(frames);
  const timeColumn = inputs.grafana.timeColumn || 'datetime';
  const timeColumnIndex = rawHeader.indexOf(timeColumn);

  if (timeColumnIndex === -1) {
    throw new Error(`Grafana 查詢結果找不到時間欄位: ${timeColumn}`);
  }

  const header = rawHeader.map((column) => (column === timeColumn ? 'datetime' : column));
  const datetimeIndex = header.indexOf('datetime');
  const records = rows.map((row) => ({
    row,
    datetime: parseDateTime(row[datetimeIndex]),
    sourceFile: `grafana:${inputs.grafana.datasourceUid}`,
  }));

  return {
    header,
    records,
    csvFiles: [`Grafana BigQuery datasource ${inputs.grafana.datasourceUid || inferDatasourceUid(requestPayload) || '(template)'}`],
  };
}

function sanitizeFilePart(value, fallback = 'all') {
  return String(value || fallback)
    .replace(/[^\w\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50) || fallback;
}

function buildGrafanaRawBaseName(query, startAt, endAt) {
  return [
    'grafana-raw',
    formatLocalTimestamp(startAt),
    formatLocalTimestamp(endAt),
    sanitizeFilePart(query.logSourceId || 'source'),
    sanitizeFilePart(query.namespace || 'All'),
    sanitizeFilePart(query.packageName || 'package'),
    sanitizeFilePart(query.contextOr || 'all'),
  ].join('-');
}

async function writeCsvRowsWithProgress(filePath, rows, progressLabel) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });

  const handle = await fs.open(filePath, 'w');
  const total = rows.length;
  const progressEvery = Math.max(1, Math.min(1000, Math.ceil(total / 20)));

  try {
    for (let index = 0; index < rows.length; index += 1) {
      await handle.write(`${stringifyCsv([rows[index]])}\n`);

      if (index === 0 || index + 1 === total || (index + 1) % progressEvery === 0) {
        const percent = total === 0 ? 100 : Math.round(((index + 1) / total) * 100);
        process.stdout.write(`\r${progressLabel}: ${index + 1}/${total} (${percent}%)`);
      }
    }
  } finally {
    await handle.close();
    process.stdout.write('\n');
  }
}

async function fetchAndSaveGrafanaLogs(inputs) {
  const query = inputs.grafanaQuery;
  const dataStartAt = parseDateTime(query.dataStart);
  const dataEndAt = parseDateTime(query.dataEnd);

  if (dataStartAt > dataEndAt) {
    throw new Error('資料來源開始時間不可晚於結束時間');
  }

  const result = await readGrafanaLogs(inputs, dataStartAt, dataEndAt);
  const outputBaseName = buildGrafanaRawBaseName(query, dataStartAt, dataEndAt);
  const fetchDir = path.join(inputs.logsDir, 'grafana-fetched', outputBaseName);
  const csvPath = path.join(fetchDir, 'raw.csv');
  const outputRows = [result.header, ...result.records.map((record) => record.row)];

  console.log(`Grafana 回傳 ${result.records.length} 筆，開始儲存原始 CSV`);
  await writeCsvRowsWithProgress(csvPath, outputRows, '儲存原始 log');
  console.log(`原始 log 已儲存: ${csvPath}`);

  return {
    ...result,
    fetchDir,
    csvPath,
  };
}

function fuzzyKeywordMatch(row, keyword) {
  const haystack = row.join(' ').toLowerCase();
  const tokens = keyword
    .toLowerCase()
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean);

  if (tokens.length === 0) {
    return true;
  }

  return tokens.every((token) => haystack.includes(token));
}

function selectContextRecords(records, incidentAt, rangeInfo) {
  if (!rangeInfo) {
    return records;
  }

  if (rangeInfo.type === 'time') {
    const startAt = new Date(incidentAt.getTime() - rangeInfo.milliseconds);
    const endAt = new Date(incidentAt.getTime() + rangeInfo.milliseconds);

    return records.filter((record) => record.datetime >= startAt && record.datetime <= endAt);
  }

  const sortedRecords = [...records].sort((left, right) => left.datetime - right.datetime);
  let anchorIndex = -1;
  let smallestDistance = Infinity;

  sortedRecords.forEach((record, index) => {
    const distance = Math.abs(record.datetime.getTime() - incidentAt.getTime());

    if (distance < smallestDistance) {
      smallestDistance = distance;
      anchorIndex = index;
    }
  });

  if (anchorIndex === -1) {
    return [];
  }

  const startIndex = Math.max(0, anchorIndex - rangeInfo.count);
  const endIndex = Math.min(sortedRecords.length, anchorIndex + rangeInfo.count + 1);

  return sortedRecords.slice(startIndex, endIndex);
}

function getRecordTimeBounds(records) {
  if (records.length === 0) {
    return { startAt: null, endAt: null };
  }

  const sortedRecords = [...records].sort((left, right) => left.datetime - right.datetime);

  return {
    startAt: sortedRecords[0].datetime,
    endAt: sortedRecords[sortedRecords.length - 1].datetime,
  };
}

function padNumber(value, length = 2) {
  return String(value).padStart(length, '0');
}

function formatLocalTimestamp(date) {
  return [
    date.getFullYear(),
    padNumber(date.getMonth() + 1),
    padNumber(date.getDate()),
  ].join('-') + '_' + [
    padNumber(date.getHours()),
    padNumber(date.getMinutes()),
    padNumber(date.getSeconds()),
  ].join('-') + '-' + padNumber(date.getMilliseconds(), 3);
}

function formatDisplayDateTime(date) {
  return [
    date.getFullYear(),
    padNumber(date.getMonth() + 1),
    padNumber(date.getDate()),
  ].join('-') + ' ' + [
    padNumber(date.getHours()),
    padNumber(date.getMinutes()),
    padNumber(date.getSeconds()),
  ].join(':') + '.' + padNumber(date.getMilliseconds(), 3);
}

function buildOutputBaseName(datetime, range, keyword) {
  const timestamp = datetime ? formatLocalTimestamp(datetime) : 'all-time';
  const rangePart = datetime ? range : null;
  const safeKeyword = keyword
    .replace(/[^\w\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'all';

  return ['filtered', timestamp, rangePart, safeKeyword].filter(Boolean).join('-');
}

function sanitizeOutputBaseName(value) {
  return String(value || '')
    .trim()
    .replace(/[^\w\u4e00-\u9fa5.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function recordToObject(header, record) {
  const result = {};

  header.forEach((column, index) => {
    result[column] = record.row[index] || '';
  });

  result.source_file = record.sourceFile;
  return result;
}

function buildReportData(header, records) {
  return {
    header: [...header, 'source_file'],
    records: records.map((record) => recordToObject(header, record)),
  };
}

function renderField(label, value, options = {}) {
  if (!value) {
    return '';
  }

  const className = options.monospace ? 'field-value monospace' : 'field-value';

  return `
        <div class="field">
          <div class="field-label">${escapeHtml(label)}</div>
          <pre class="${className}">${escapeHtml(value)}</pre>
        </div>`;
}

function normalizeLogLevel(value) {
  const normalized = String(value || 'UNKNOWN').trim() || 'UNKNOWN';

  return normalized.toLowerCase();
}

function formatLevelLabel(value) {
  return normalizeLogLevel(value).toUpperCase();
}

function renderFilterButton(filter, label, count, isActive = false) {
  return `
        <button
          type="button"
          class="filter-button${isActive ? ' active' : ''}"
          data-filter="${escapeHtml(filter)}"
        >
          ${escapeHtml(label)} <span>${escapeHtml(count)}</span>
        </button>`;
}

function renderHtmlReport(options) {
  const {
    header,
    records,
    csvFiles,
    inputs,
    startAt,
    endAt,
    rangeInfo,
    dataScriptName,
    timeMatchedCount,
    hasTimeFilter,
  } = options;
  const keywordText = inputs.keyword || '未輸入，保留時間範圍內全部 log';
  const incidentText = hasTimeFilter ? inputs.datetime : '未輸入，不限制時間';
  const rangeText = hasTimeFilter
    ? (rangeInfo && rangeInfo.type === 'count' ? `前後各 ${rangeInfo.count} 筆` : `${inputs.range}（前後各 ${inputs.range}）`)
    : '未套用';
  const queryTimeText = hasTimeFilter && startAt && endAt
    ? `${formatDisplayDateTime(startAt)} ~ ${formatDisplayDateTime(endAt)}`
    : (hasTimeFilter ? '沒有符合上下文範圍的 log' : '不限制時間');
  const generatedAt = new Date();

  return `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Filtered Logs Report</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f6f8fb;
      --panel: #ffffff;
      --text: #1f2937;
      --muted: #6b7280;
      --border: #d7dde8;
      --accent: #2563eb;
      --danger: #b91c1c;
      --warn: #b45309;
      --code-bg: #f3f4f6;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0f172a;
        --panel: #111827;
        --text: #e5e7eb;
        --muted: #9ca3af;
        --border: #334155;
        --accent: #60a5fa;
        --danger: #f87171;
        --warn: #fbbf24;
        --code-bg: #020617;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      line-height: 1.5;
    }
    main {
      width: min(1180px, calc(100% - 32px));
      margin: 32px auto;
    }
    h1, h2 { margin: 0; line-height: 1.25; }
    h1 { font-size: 28px; margin-bottom: 16px; }
    h2 { font-size: 16px; font-weight: 650; word-break: break-word; }
    .summary, .log-card, .filter-panel {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 16px;
      box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
    }
    .summary, .filter-panel { padding: 20px; margin-bottom: 20px; }
    .summary-grid, .meta-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 12px;
    }
    .summary-grid div, .meta-grid div {
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 10px 12px;
      min-width: 0;
      word-break: break-word;
    }
    .summary-grid span, .meta-grid span, .field-label, label {
      display: block;
      color: var(--muted);
      font-size: 12px;
      margin-bottom: 4px;
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }
    .controls {
      display: grid;
      grid-template-columns: minmax(240px, 1fr) 180px 140px;
      gap: 12px;
      align-items: end;
    }
    input, select, button {
      width: 100%;
      border: 1px solid var(--border);
      border-radius: 12px;
      background: var(--panel);
      color: var(--text);
      font: inherit;
      padding: 10px 12px;
    }
    button {
      cursor: pointer;
      font-weight: 650;
    }
    button:disabled {
      cursor: not-allowed;
      opacity: 0.5;
    }
    .status-row {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 12px;
      margin-top: 14px;
      color: var(--muted);
      font-size: 13px;
    }
    .pager {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .pager button {
      width: auto;
      padding: 7px 12px;
    }
    .log-list {
      display: grid;
      gap: 16px;
    }
    .log-card {
      padding: 18px;
    }
    .log-card-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 16px;
      margin-bottom: 14px;
    }
    .log-index {
      color: var(--accent);
      font-size: 13px;
      font-weight: 700;
      margin-bottom: 4px;
    }
    .level {
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 4px 10px;
      font-size: 12px;
      font-weight: 700;
      white-space: nowrap;
    }
    .level-error {
      color: var(--danger);
      border-color: currentColor;
    }
    .level-warn, .level-warning {
      color: var(--warn);
      border-color: currentColor;
    }
    .field {
      margin-top: 14px;
    }
    pre {
      margin: 0;
      white-space: pre-wrap;
      word-break: break-word;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12px;
    }
    .field-value {
      background: var(--code-bg);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 12px;
      max-height: 320px;
      overflow: auto;
    }
    details { margin-top: 14px; }
    summary {
      cursor: pointer;
      color: var(--accent);
      font-weight: 650;
    }
    table {
      width: 100%;
      margin-top: 10px;
      border-collapse: collapse;
      table-layout: fixed;
    }
    th, td {
      border: 1px solid var(--border);
      padding: 8px;
      vertical-align: top;
    }
    th {
      width: 180px;
      color: var(--muted);
      text-align: left;
      font-weight: 600;
    }
    .empty {
      padding: 32px;
      text-align: center;
      color: var(--muted);
    }
    @media (max-width: 760px) {
      .controls { grid-template-columns: 1fr; }
      .status-row { display: block; }
      .pager { margin-top: 12px; }
    }
  </style>
</head>
<body>
  <main>
    <h1>Filtered Logs Report</h1>

    <section class="summary">
      <div class="summary-grid">
        <div><span>問題發生時間</span>${escapeHtml(incidentText)}</div>
        <div><span>上下文範圍</span>${escapeHtml(rangeText)}</div>
        <div><span>行為關鍵字</span>${escapeHtml(keywordText)}</div>
        <div><span>實際查詢時間</span>${escapeHtml(queryTimeText)}</div>
        <div><span>讀取資料來源數</span>${escapeHtml(csvFiles.length)}</div>
        <div><span>上下文範圍內筆數</span>${escapeHtml(timeMatchedCount)}</div>
        <div><span>初始關鍵字匹配筆數</span>${escapeHtml(records.length)}</div>
        <div><span>報告產生時間</span>${escapeHtml(formatDisplayDateTime(generatedAt))}</div>
      </div>
    </section>

    <section class="filter-panel">
      <div class="controls">
        <div>
          <label for="search-input">關鍵字查詢</label>
          <input id="search-input" type="search" placeholder="輸入關鍵字，可用空白分隔多個條件">
        </div>
        <div>
          <label for="level-filter">Level</label>
          <select id="level-filter">
            <option value="all">全部</option>
          </select>
        </div>
        <div>
          <label for="page-size">每頁筆數</label>
          <select id="page-size">
            <option value="20">20</option>
            <option value="50" selected>50</option>
            <option value="100">100</option>
            <option value="200">200</option>
          </select>
        </div>
      </div>
      <div class="status-row">
        <div>目前顯示 <span id="visible-count">0</span> / <span id="total-count">0</span> 筆</div>
        <div class="pager">
          <button id="prev-page" type="button">上一頁</button>
          <span id="page-status">第 0 / 0 頁</span>
          <button id="next-page" type="button">下一頁</button>
        </div>
      </div>
    </section>

    <section id="log-list" class="log-list">
      <div class="summary empty">載入 log 資料中...</div>
    </section>
  </main>

  <script src="${escapeHtml(dataScriptName || '')}"></script>
  <script>
    (function () {
      var data = window.__LOG_REPORT_DATA__ || { header: [], records: [] };
      var allRecords = data.records || [];
      var header = data.header || [];
      var searchInput = document.getElementById('search-input');
      var levelFilter = document.getElementById('level-filter');
      var pageSizeSelect = document.getElementById('page-size');
      var visibleCount = document.getElementById('visible-count');
      var totalCount = document.getElementById('total-count');
      var pageStatus = document.getElementById('page-status');
      var prevPage = document.getElementById('prev-page');
      var nextPage = document.getElementById('next-page');
      var logList = document.getElementById('log-list');
      var currentPage = 1;
      var filteredRecords = [];

      function escapeHtmlClient(value) {
        return String(value == null ? '' : value)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }

      function normalizeLevel(value) {
        return String(value || 'UNKNOWN').trim().toLowerCase() || 'unknown';
      }

      function levelLabel(value) {
        return normalizeLevel(value).toUpperCase();
      }

      function recordText(record) {
        return header.map(function (column) {
          return record[column] || '';
        }).join(' ').toLowerCase();
      }

      function matchesSearch(record, tokens) {
        if (tokens.length === 0) {
          return true;
        }

        var text = recordText(record);
        return tokens.every(function (token) {
          return text.indexOf(token) !== -1;
        });
      }

      function populateLevels() {
        var counts = {};

        allRecords.forEach(function (record) {
          var level = normalizeLevel(record.level_name);
          counts[level] = (counts[level] || 0) + 1;
        });

        Object.keys(counts).sort().forEach(function (level) {
          var option = document.createElement('option');
          option.value = level;
          option.textContent = level.toUpperCase() + ' (' + counts[level] + ')';
          levelFilter.appendChild(option);
        });
      }

      function applyFilters() {
        var tokens = searchInput.value.toLowerCase().split(/\\s+/).map(function (token) {
          return token.trim();
        }).filter(Boolean);
        var selectedLevel = levelFilter.value;

        filteredRecords = allRecords.filter(function (record) {
          var matchesLevel = selectedLevel === 'all' || normalizeLevel(record.level_name) === selectedLevel;
          return matchesLevel && matchesSearch(record, tokens);
        });

        currentPage = 1;
        renderPage();
      }

      function renderField(label, value) {
        if (!value) {
          return '';
        }

        return '<div class="field"><div class="field-label">' + escapeHtmlClient(label) + '</div><pre class="field-value">' + escapeHtmlClient(value) + '</pre></div>';
      }

      function renderRecord(record, absoluteIndex) {
        var level = normalizeLevel(record.level_name);
        var details = header.map(function (column) {
          return '<tr><th>' + escapeHtmlClient(column) + '</th><td><pre>' + escapeHtmlClient(record[column]) + '</pre></td></tr>';
        }).join('');

        return '<article class="log-card">' +
          '<div class="log-card-header"><div><div class="log-index">#' + (absoluteIndex + 1) + '</div><h2>' + escapeHtmlClient(record.title || record.message || '(無標題)') + '</h2></div>' +
          '<span class="level level-' + escapeHtmlClient(level) + '">' + escapeHtmlClient(levelLabel(record.level_name)) + '</span></div>' +
          '<div class="meta-grid">' +
          '<div><span>時間</span>' + escapeHtmlClient(record.datetime) + '</div>' +
          '<div><span>namespace</span>' + escapeHtmlClient(record.namespace) + '</div>' +
          '<div><span>category</span>' + escapeHtmlClient(record.category) + '</div>' +
          '<div><span>來源檔</span>' + escapeHtmlClient(record.source_file) + '</div>' +
          '</div>' +
          renderField('message', record.message) +
          renderField('extra', record.extra) +
          renderField('context_str', record.context_str) +
          '<details><summary>查看完整欄位</summary><table><tbody>' + details + '</tbody></table></details>' +
          '</article>';
      }

      function renderPage() {
        var pageSize = Number(pageSizeSelect.value);
        var totalPages = Math.max(1, Math.ceil(filteredRecords.length / pageSize));

        if (currentPage > totalPages) {
          currentPage = totalPages;
        }

        var start = (currentPage - 1) * pageSize;
        var pageRecords = filteredRecords.slice(start, start + pageSize);

        visibleCount.textContent = String(filteredRecords.length);
        totalCount.textContent = String(allRecords.length);
        pageStatus.textContent = '第 ' + currentPage + ' / ' + totalPages + ' 頁';
        prevPage.disabled = currentPage <= 1;
        nextPage.disabled = currentPage >= totalPages;

        if (pageRecords.length === 0) {
          logList.innerHTML = '<div class="summary empty">沒有符合條件的 log。</div>';
          return;
        }

        logList.innerHTML = pageRecords.map(function (record, index) {
          return renderRecord(record, start + index);
        }).join('');
      }

      searchInput.addEventListener('input', applyFilters);
      levelFilter.addEventListener('change', applyFilters);
      pageSizeSelect.addEventListener('change', applyFilters);
      prevPage.addEventListener('click', function () {
        currentPage -= 1;
        renderPage();
      });
      nextPage.addEventListener('click', function () {
        currentPage += 1;
        renderPage();
      });

      populateLevels();
      applyFilters();
    }());
  </script>
</body>
</html>`;
  const levelCounts = records.reduce((counts, record) => {
    const row = recordToObject(header, record);
    const level = normalizeLogLevel(row.level_name);

    counts.set(level, (counts.get(level) || 0) + 1);
    return counts;
  }, new Map());
  const errorCount = levelCounts.get('error') || 0;
  const infoCount = levelCounts.get('info') || 0;
  const otherCount = records.length - errorCount - infoCount;
  const extraLevelButtons = Array.from(levelCounts.entries())
    .filter(([level]) => level !== 'error' && level !== 'info')
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([level, count]) => renderFilterButton(`level:${level}`, formatLevelLabel(level), count))
    .join('');
  const filterButtons = [
    renderFilterButton('all', '全部', records.length, true),
    renderFilterButton('level:error', 'ERROR', errorCount),
    renderFilterButton('level:info', 'INFO', infoCount),
    renderFilterButton('other', '其他', otherCount),
    extraLevelButtons,
  ].join('');

  const cards = records.map((record, index) => {
    const row = recordToObject(header, record);
    const level = normalizeLogLevel(row.level_name);
    const details = [...header, 'source_file']
      .map((column) => {
        const value = column === 'source_file' ? record.sourceFile : row[column];
        return `
              <tr>
                <th>${escapeHtml(column)}</th>
                <td><pre>${escapeHtml(value)}</pre></td>
              </tr>`;
      })
      .join('');

    return `
      <article class="log-card" data-level="${escapeHtml(level)}">
        <div class="log-card-header">
          <div>
            <div class="log-index">#${index + 1}</div>
            <h2>${escapeHtml(row.title || row.message || '(無標題)')}</h2>
          </div>
          <span class="level level-${escapeHtml(level)}">
            ${escapeHtml(formatLevelLabel(row.level_name))}
          </span>
        </div>

        <div class="meta-grid">
          <div><span>時間</span>${escapeHtml(row.datetime)}</div>
          <div><span>namespace</span>${escapeHtml(row.namespace)}</div>
          <div><span>category</span>${escapeHtml(row.category)}</div>
          <div><span>來源檔</span>${escapeHtml(record.sourceFile)}</div>
        </div>

        ${renderField('message', row.message, { monospace: true })}
        ${renderField('extra', row.extra, { monospace: true })}
        ${renderField('context_str', row.context_str, { monospace: true })}

        <details>
          <summary>查看完整欄位</summary>
          <table>
            <tbody>${details}</tbody>
          </table>
        </details>
      </article>`;
  }).join('');

  return `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Filtered Logs Report</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f6f8fb;
      --panel: #ffffff;
      --text: #1f2937;
      --muted: #6b7280;
      --border: #d7dde8;
      --accent: #2563eb;
      --danger: #b91c1c;
      --warn: #b45309;
      --code-bg: #f3f4f6;
    }

    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0f172a;
        --panel: #111827;
        --text: #e5e7eb;
        --muted: #9ca3af;
        --border: #334155;
        --accent: #60a5fa;
        --danger: #f87171;
        --warn: #fbbf24;
        --code-bg: #020617;
      }
    }

    * {
      box-sizing: border-box;
    }

    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      line-height: 1.5;
    }

    main {
      width: min(1180px, calc(100% - 32px));
      margin: 32px auto;
    }

    h1, h2 {
      margin: 0;
      line-height: 1.25;
    }

    h1 {
      font-size: 28px;
      margin-bottom: 16px;
    }

    h2 {
      font-size: 16px;
      font-weight: 650;
      word-break: break-word;
    }

    .summary, .log-card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 16px;
      box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
    }

    .summary {
      padding: 20px;
      margin-bottom: 20px;
    }

    .summary-grid, .meta-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 12px;
    }

    .summary-grid div, .meta-grid div {
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 10px 12px;
      min-width: 0;
      word-break: break-word;
    }

    .summary-grid span, .meta-grid span, .field-label {
      display: block;
      color: var(--muted);
      font-size: 12px;
      margin-bottom: 4px;
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }

    .filter-panel {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 16px;
      box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
      padding: 16px;
      margin-bottom: 20px;
    }

    .filter-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 12px;
    }

    .filter-title {
      font-weight: 700;
    }

    .visible-count {
      color: var(--muted);
      font-size: 13px;
    }

    .filter-buttons {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }

    .filter-button {
      appearance: none;
      border: 1px solid var(--border);
      border-radius: 999px;
      background: transparent;
      color: var(--text);
      cursor: pointer;
      font: inherit;
      font-size: 13px;
      font-weight: 650;
      padding: 7px 12px;
    }

    .filter-button span {
      color: var(--muted);
      margin-left: 4px;
    }

    .filter-button:hover, .filter-button.active {
      border-color: var(--accent);
      color: var(--accent);
    }

    .log-list {
      display: grid;
      gap: 16px;
    }

    .log-card {
      padding: 18px;
    }

    .log-card-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 16px;
      margin-bottom: 14px;
    }

    .log-index {
      color: var(--accent);
      font-size: 13px;
      font-weight: 700;
      margin-bottom: 4px;
    }

    .level {
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 4px 10px;
      font-size: 12px;
      font-weight: 700;
      white-space: nowrap;
    }

    .level-error {
      color: var(--danger);
      border-color: currentColor;
    }

    .level-warn, .level-warning {
      color: var(--warn);
      border-color: currentColor;
    }

    .field {
      margin-top: 14px;
    }

    pre {
      margin: 0;
      white-space: pre-wrap;
      word-break: break-word;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12px;
    }

    .field-value {
      background: var(--code-bg);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 12px;
      max-height: 320px;
      overflow: auto;
    }

    details {
      margin-top: 14px;
    }

    summary {
      cursor: pointer;
      color: var(--accent);
      font-weight: 650;
    }

    table {
      width: 100%;
      margin-top: 10px;
      border-collapse: collapse;
      table-layout: fixed;
    }

    th, td {
      border: 1px solid var(--border);
      padding: 8px;
      vertical-align: top;
    }

    th {
      width: 180px;
      color: var(--muted);
      text-align: left;
      font-weight: 600;
    }

    .empty {
      padding: 32px;
      text-align: center;
      color: var(--muted);
    }

    .hidden {
      display: none;
    }
  </style>
</head>
<body>
  <main>
    <h1>Filtered Logs Report</h1>

    <section class="summary">
      <div class="summary-grid">
        <div><span>問題發生時間</span>${escapeHtml(incidentText)}</div>
        <div><span>上下文範圍</span>${escapeHtml(rangeText)}</div>
        <div><span>行為關鍵字</span>${escapeHtml(keywordText)}</div>
        <div><span>實際查詢時間</span>${escapeHtml(queryTimeText)}</div>
        <div><span>讀取資料來源數</span>${escapeHtml(csvFiles.length)}</div>
        <div><span>時間範圍內筆數</span>${escapeHtml(timeMatchedCount)}</div>
        <div><span>關鍵字匹配筆數</span>${escapeHtml(records.length)}</div>
        <div><span>報告產生時間</span>${escapeHtml(formatDisplayDateTime(generatedAt))}</div>
      </div>
    </section>

    <section class="filter-panel">
      <div class="filter-header">
        <div class="filter-title">Level 快速篩選</div>
        <div class="visible-count">目前顯示 <span id="visible-count">${escapeHtml(records.length)}</span> / ${escapeHtml(records.length)} 筆</div>
      </div>
      <div class="filter-buttons">
        ${filterButtons}
      </div>
    </section>

    <section class="log-list">
      ${records.length > 0 ? cards : '<div class="summary empty">沒有符合條件的 log。</div>'}
    </section>
  </main>
  <script>
    (function () {
      var buttons = Array.prototype.slice.call(document.querySelectorAll('.filter-button'));
      var cards = Array.prototype.slice.call(document.querySelectorAll('.log-card'));
      var visibleCount = document.getElementById('visible-count');

      function matchesFilter(card, filter) {
        var level = card.getAttribute('data-level') || 'unknown';

        if (filter === 'all') {
          return true;
        }

        if (filter === 'other') {
          return level !== 'error' && level !== 'info';
        }

        if (filter.indexOf('level:') === 0) {
          return level === filter.slice('level:'.length);
        }

        return true;
      }

      function applyFilter(filter) {
        var count = 0;

        cards.forEach(function (card) {
          var shouldShow = matchesFilter(card, filter);
          card.classList.toggle('hidden', !shouldShow);

          if (shouldShow) {
            count += 1;
          }
        });

        buttons.forEach(function (button) {
          button.classList.toggle('active', button.getAttribute('data-filter') === filter);
        });

        if (visibleCount) {
          visibleCount.textContent = String(count);
        }
      }

      buttons.forEach(function (button) {
        button.addEventListener('click', function () {
          applyFilter(button.getAttribute('data-filter') || 'all');
        });
      });
    }());
  </script>
</body>
</html>`;
}

async function main() {
  const rawArgv = process.argv.slice(2);
  const args = parseArgs(rawArgv);
  if (args.help || args.h) {
    printHelp();
    process.exit(0);
  }

  if (rawArgv[0] === 'serve') {
    const { start } = require('./lib/server.js');
    await start({ args });
    return;
  }

  const source = String(args.source || process.env.LOG_FILTER_SOURCE || 'csv').trim().toLowerCase();

  if (!['csv', 'grafana'].includes(source)) {
    throw new Error(`不支援的 log 來源: ${source}`);
  }

  const outputName = await promptOutputName(args);
  let baseInputs = {
    source,
    outputName,
    logsDir: path.resolve(ROOT_DIR, args['logs-dir'] || DEFAULT_LOGS_DIR),
    outDir: path.resolve(ROOT_DIR, args['out-dir'] || DEFAULT_OUTPUT_DIR),
  };

  if (source === 'grafana') {
    const grafanaInputs = await promptGrafanaInputs(args);

    baseInputs = {
      ...baseInputs,
      ...grafanaInputs,
    };

    const fetched = await fetchAndSaveGrafanaLogs(baseInputs);
    baseInputs.logsDir = fetched.fetchDir;
  }

  const filterInputs = await promptOriginalFilterInputs(args);
  const inputs = {
    ...baseInputs,
    ...filterInputs,
  };
  const hasTimeFilter = inputs.datetime !== '';
  const incidentAt = hasTimeFilter ? parseDateTime(inputs.datetime) : null;
  const rangeInfo = hasTimeFilter ? parseRange(inputs.range) : null;
  let startAt = hasTimeFilter && rangeInfo.type === 'time'
    ? new Date(incidentAt.getTime() - rangeInfo.milliseconds)
    : null;
  let endAt = hasTimeFilter && rangeInfo.type === 'time'
    ? new Date(incidentAt.getTime() + rangeInfo.milliseconds)
    : null;

  const { header, records, csvFiles } = await readCsvLogs(inputs.logsDir);

  if (!header) {
    throw new Error('沒有可處理的 CSV log 資料');
  }

  const timeMatched = hasTimeFilter ? selectContextRecords(records, incidentAt, rangeInfo) : records;

  if (hasTimeFilter && rangeInfo.type === 'count') {
    const bounds = getRecordTimeBounds(timeMatched);
    startAt = bounds.startAt;
    endAt = bounds.endAt;
  }

  const keywordMatched = timeMatched.filter((record) => fuzzyKeywordMatch(record.row, inputs.keyword));
  const outputRows = [[...header, 'source_file'], ...keywordMatched.map((record) => [...record.row, record.sourceFile])];

  await fs.mkdir(inputs.outDir, { recursive: true });

  const outputBaseName = sanitizeOutputBaseName(inputs.outputName)
    || buildOutputBaseName(incidentAt, inputs.range, inputs.keyword);
  const csvOutputPath = path.join(inputs.outDir, `${outputBaseName}.csv`);
  const htmlOutputPath = path.join(inputs.outDir, `${outputBaseName}.html`);
  const dataOutputName = `${outputBaseName}.data.js`;
  const dataOutputPath = path.join(inputs.outDir, dataOutputName);
  const htmlReport = renderHtmlReport({
    header,
    records: keywordMatched,
    csvFiles,
    inputs,
    startAt,
    endAt,
    rangeInfo,
    dataScriptName: dataOutputName,
    timeMatchedCount: timeMatched.length,
    hasTimeFilter,
  });
  const reportData = buildReportData(header, keywordMatched);

  await fs.writeFile(csvOutputPath, `${stringifyCsv(outputRows)}\n`, 'utf8');
  await fs.writeFile(dataOutputPath, `window.__LOG_REPORT_DATA__ = ${JSON.stringify(reportData)};\n`, 'utf8');
  await fs.writeFile(htmlOutputPath, htmlReport, 'utf8');

  console.log(`已讀取 ${csvFiles.length} 個資料來源`);
  console.log(`上下文範圍: ${hasTimeFilter && startAt && endAt ? `${startAt.toLocaleString()} ~ ${endAt.toLocaleString()}` : '不限制時間'}`);
  console.log(`上下文範圍內筆數: ${timeMatched.length}`);
  console.log(`關鍵字匹配筆數: ${keywordMatched.length}`);
  console.log(`CSV 輸出檔案: ${csvOutputPath}`);
  console.log(`HTML 資料檔案: ${dataOutputPath}`);
  console.log(`HTML 閱讀頁面: ${htmlOutputPath}`);
}

module.exports = {
  ROOT_DIR,
  DEFAULT_CONFIG_PATH,
  DEFAULT_GRAFANA_REQUEST_FILE,
  DEFAULT_GRAFANA_DATASOURCE_TYPE,
  DEFAULT_GRAFANA_LIMIT,
  GRAFANA_LOG_SOURCES,
  pickValue,
  parsePositiveInteger,
  readJsonFileIfExists,
  writeJsonFile,
  resolveConfigPath,
  buildGrafanaConfig,
  resolveGrafanaLogSource,
  parseDateTime,
  parseRange,
  normalizeGrafanaUrl,
  buildTemplateContext,
  readGrafanaSql,
  buildGrafanaSql,
  readGrafanaRequest,
  inferDatasourceUid,
  buildGrafanaRequestPayload,
  finalizeGrafanaRequestPayload,
  buildGrafanaRequest,
  requestJson,
  postGrafanaQuery,
  formatGrafanaValue,
  grafanaFramesToRows,
  extractGrafanaFrames,
  readGrafanaLogs,
  selectContextRecords,
  getRecordTimeBounds,
};

if (require.main === module) {
  main().catch((error) => {
    console.error(`錯誤: ${error.message}`);
    process.exit(1);
  });
}
