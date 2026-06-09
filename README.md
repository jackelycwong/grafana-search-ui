# grafana-search-ui

> A local web UI + proxy server for faster Grafana / BigQuery log debugging.  
> Chip-based filters, time picker, pattern grouping, correlate across services — all running on `localhost:3000`, no extra infra needed.  
> 📖 [中文說明見下方](#為什麼做這個工具)

```bash
npm install && npm run dev   # then open http://localhost:3000
```

---

幫 RD 在 Grafana / BigQuery 上更快做 log debug 查詢的本地工具。

提供兩種使用方式：
- **CLI**（單次批次撈）：`node log-filter.js --datetime ... --range ...`
- **Web UI + local server**（持續查詢、推薦日常用）：`npm run dev` → `localhost:3000`

---

## 為什麼做這個工具

### 原工作流痛點

```
看 bug 單 → 找 proj api path → 進 Grafana 查 log →
抓錨點上下 1~2 分鐘看 details → 雜訊太多肉眼篩
```

每一步都會反覆切換、重打條件，且 Grafana 結果頁上看不出哪幾筆「跟這次 bug 真的相關」。

### 當前目標

1. 降低從 bug 單到找到關鍵 log 的摩擦力
2. **持續查詢** — 同一個 session drill down，不開新分頁
3. **可讀性** — keyword 高亮、context ID 彩色 chip、message 分群去 noise
4. **大片段 vs 聚焦** 分開：追蹤（±1-5min 重打主查詢） vs 二次查詢（同 ID 鄰近 log）

---

## 長期目標：交給 AI 做自動化 log 定位

當前 Web UI 是**暫時性方案**——目的是先解掉人工摩擦力，並順手把後端 API 打磨成 AI agent 能直接吃的契約：

```
JIRA bug 單 → AI agent 抽 timestamp / id / api path / exception →
  /api/schema   (知道資料源長什麼樣)
  /api/query    (撈 raw rows，每筆帶 _row_id 穩定 hash)
  /api/aggregate (group by 看分佈，cost cheap)
  /api/patterns  (message template 分群，noise denoise)
  /api/correlate (跨服務沿 trace_id 串)
→ 產出「可能根因 + log evidence」報告
```

人類 UI 跟 AI agent **吃同一組 endpoint**、共用查詢/過濾/correlate 邏輯。

---

## 啟動

```bash
npm install                    # 第一次安裝 nodemon dev dep
npm run dev                    # 推薦：nodemon auto-reload (port 3000)
npm run serve                  # 單跑、不 reload
npm run dev -- --port 3001     # 自訂 port

node log-filter.js --help      # 原 CLI 模式（單次撈，CSV/HTML 輸出）
```

開瀏覽器 `http://localhost:3000` 進 Web UI。首次沒 cookie 會跳登入表單。

---

## Web UI 功能總覽

### 認證
- **登入表單三欄**：Grafana URL / Email / Password 並排填入
- Grafana URL 可在登入時指定，儲存到 config 並寫回 `localStorage` 記住
- Cookie 自動寫回 `log-filter.config.json`（**密碼絕不寫 disk**）
- Cookie 過期：query 收到 Grafana 401 → 自動彈登入 → 登完**自動 re-fire 剛剛的查詢**
- 右上角 👤 avatar dropdown：清除 cookie / 顯示連接的 Grafana host

### 查詢表單（左右 split 60/40）
- **左 60% — 上 Project / 下 Log 條件**
  - Project 區：Log source（動態下拉）+ ⚙ 設定按鈕 / Project / Namespace / Package（每個都是 chip multi + localStorage 歷史）
  - Log 條件：Level / Category / Status（chip multi）/ Message 搜尋 / Context OR / Limit
- **右 40% — 時間區**
  - Grafana 風 from/to picker + Quick ranges（5m / 15m / 30m / 1h / 3h / 6h / 12h / 24h / 2d）
  - datetime-local 日歷 picker 在 from/to 旁邊
  - **「📜 最近用過」** — 用過的時間範圍記到 localStorage（max 5、可單筆刪除、點重新套用）

### 排除（Exclude）
- 結果列任一 tag（level / namespace / package / category / status / context ID）hover 浮出 ✕ 按鈕
- 點 ✕ → 加入頂部紅色「🚫 已排除」chip bar
- 排除條件下次查詢自動套（後端 SQL `NOT IN`）

### 查詢進度 + 取消
- 表單下方 indeterminate progress bar（藍紫漸層）
- 「查詢」按鈕變紅「取消查詢」
- **真實 AbortController** — 中斷 in-flight HTTP request

### 結果表格（Kibana 風）
- 欄位：`> 📍 Time | Level | Namespace | Package | Message | Status | IDs`（17 個可選 col 動態顯示）
- 左側「Fields」panel：勾選 col 顯示/隱藏（含 17 個欄位、auto-discover context ID）
- 欄位 header 拖動排序、右邊緣拖動拉寬度（存 localStorage）
- 列點 chevron 展開：完整 message + context JSON + Focus Picker
- 分頁：25 / 50 / 100 / 200 筆/頁
- 結果頂部 toolbar：追蹤視窗 select / 🗂 Patterns toggle / 💾 儲存到歷史

### Keyword 黃底高亮
- 從 query 的 messageSearch + contextOr 抽 token（含引號 phrase、`OR` / `AND` / `NOT` skip）
- 套到 row summary + 完整 message + context JSON 各欄位
- 結果區頂端 chip bar 顯示當前 keyword（message 黃 / context 藍 / namespace 紫 / package 橘）

### 兩種「跟相關 log」操作（分工明確）

| | 二次查詢（Focus Picker） | 追蹤（📍 按鈕） |
|---|---|---|
| **觸發** | 展開 row → 選 picker / 點 IDs 欄 chip | row 第一欄 📍 |
| **視窗** | 30s ~ 30m（picker 內設） | 1 / 2 / 3 / 5m（結果區頂部設） |
| **過濾** | 加 `contextOr="value"` 鎖 ID | 不加 ID 過濾、繼承當前所有條件 |
| **結果** | row 底下 inline sub-expand | **取代主結果** |
| **用途** | 看同 member/req/trace 的鄰近 log | 看那個錯誤時間點**前後整段**發生什麼 |

#### 二次查詢進階
- **任意欄位都能當 focus**（不只寫死 7 個 well-known ID）
- 自動標 priority：trace / business / session / broad
- 「💡 自動 trace」按鈕：trace_id + 5min + 跨 namespace（trace follow 跨服務）
- 「跨 namespace」checkbox：清掉 namespace filter

### Patterns 分群（去 noise）
- 結果區「🗂 Patterns」toggle
- client-side normalize message：UUID / 數字 / email / IP / path / quoted string 替換成 `<UUID>` `<N>` `<EMAIL>` 等 placeholder
- 把同 template 的 row 群起、列 Top 20（count + percent）
- 點 pattern → client-side 過濾結果到該 template
- 看出 `redeem coupon failed: upstream timeout after <N>ms` 出現 60% → 知道哪類訊息在洗版

### 歷史紀錄
- 結果區右上 「💾 儲存到歷史」按鈕（**手動存**，不每次查詢自動存）
- 存當前**分頁**前 100 筆 + query 條件 + meta
- 頂部 history bar 列最多 5 筆（time + count + 條件摘要）
- 點切換顯示舊查詢結果、「清空」一次清掉
- 存 localStorage

---

## 後端 API（給人類 UI 跟 AI agent 共用）

所有 endpoint 走 `localhost:3000`、回 `{data, meta}` 或 `{error: {code, message}}` 統一 schema。

| Endpoint | 用途 |
|---|---|
| `POST /api/login` | 帳密登入（可附 `grafanaUrl` 覆蓋設定），回 `{ok, expiresAt}`，自動寫 cookie |
| `GET /api/status` | 連線狀態（hasCookie / hasToken / grafanaUrl） |
| `GET /api/log-sources` | 讀取目前設定的 log sources 列表（空陣列 = 尚未設定） |
| `POST /api/log-sources` | 儲存 log sources（`{sources: [{id,label,project,dataset,table}]}`），寫入 config |
| `POST /api/query` | 主查詢（dataStart/dataEnd + 各種 filter + exclude），回 rows（每筆帶 `_row_id` 穩定 sha1 hash） |
| `POST /api/schema` | 抽 sample 跑 introspection，回 `{fields: [{name, type, cardinality, coverage, sample_values}]}` |
| `POST /api/aggregate` | `{group_by:["level_name","namespace"]}` → `{groups:[{keys, count, percent}]}`，cost cheap、不回 raw rows |
| `POST /api/patterns` | message template 分群，回 `{patterns:[{template, count, sample_row_ids}]}` |
| `POST /api/correlate` | `{anchor, key, value, window_seconds, cross_namespace}` → 同 key=value ±N 秒、可跨 namespace |

Error codes：`auth_expired` / `auth_invalid` / `bad_request` / `upstream_5xx` / `internal_error`

---

## 配置

### Log Sources 設定

Log source 定義 BigQuery 的目標資料表，**透過 UI 管理**（點 Log source 旁 ⚙ 齒輪），存回 config：

```json
{
  "logSources": [
    {
      "id": "my-prod-logs",
      "label": "Production Logs",
      "project": "my-gcp-project",
      "dataset": "prod_logs",
      "table": "log"
    }
  ]
}
```

未設定時查詢面板的下拉顯示提示，需先點 ⚙ 新增至少一個 source。

### Grafana 連線設定（`log-filter.config.json`，git-ignored）

```json
{
  "grafana": {
    "url": "https://grafana.example.com",
    "cookie": "grafana_session=...",
    "token": "",
    "datasourceUid": "",
    "datasourceType": "grafana-bigquery-datasource",
    "requestFile": "grafana-request.example.json",
    "limit": 100000,
    "timeColumn": "datetime"
  }
}
```

- `url`：Grafana 網址，也可在 UI 登入表單即時填入
- `cookie`：登入後自動寫回；可預先貼好跳過登入畫面
- `token`：Service Account token（優先於 cookie），UI 尚未提供設定畫面
- `requestFile`：BigQuery 查詢 SQL 模板（template 變數見下）

### SQL 模板變數（`grafana-request.example.json`）

| 變數 | 用途 |
|---|---|
| `{{start_iso}} / {{end_iso}} / {{start_ms}} / {{end_ms}}` | 時間範圍多種格式 |
| `{{project_filter}} / {{project_sql_list}}` | Project IN 子句（短路判斷） |
| `{{namespace_filter}} / {{namespace_sql_list}}` | Namespace |
| `{{package_name_filter}} / {{package_name_sql_list}}` | Package |
| `{{level_name_filter}} / {{level_name_sql_list}}` | Level |
| `{{category_filter}} / {{category_sql_list}}` | Category |
| `{{status_filter}} / {{status_sql_list}}` | Status code |
| `{{message_search_sql}}` | BigQuery `SEARCH(message, ...)` 語法 |
| `{{context_or_sql}}` | `SEARCH(TO_JSON_STRING(context), ...)` |
| `{{exclude_*_filter}} / {{exclude_*_sql_list}}` | 對應的 `NOT IN` 排除子句 |
| `{{exclude_context_filter}} / {{exclude_context_search_sql}}` | context 內 key=value 排除 |
| `{{limit}}` | row 數 |
| `{{bq_project}} / {{bq_dataset}} / {{bq_table}}` | log source 對應的 BigQuery 表（來自 Log Source 設定） |

---

## 瀏覽器儲存（localStorage）

所有 UI 狀態存在**瀏覽器 localStorage**（key prefix: `lst:`），不上傳、不寫 disk：

| Key | 內容 |
|---|---|
| `lst:project-history` | Project chip 輸入歷史 |
| `lst:namespace-history` | Namespace chip 輸入歷史 |
| `lst:package-history` | Package chip 輸入歷史 |
| `lst:level-history` | Level chip 輸入歷史 |
| `lst:category-history` | Category chip 輸入歷史 |
| `lst:status-history` | Status chip 輸入歷史 |
| `lst:query-history` | 💾「儲存到歷史」的查詢結果（最多 5 筆，每筆最多 100 rows） |
| `lst:recent-time-ranges` | 最近用過的時間範圍（最多 5 筆） |
| `lst:column-state` | 欄位顯示 / 順序 / 寬度 |
| `lst:fields-collapsed` | Fields 側欄收起狀態 |
| `lst:grafana-url` | 上次填的 Grafana URL（登入表單預填用） |
| `lst:trace-window-seconds` | 追蹤視窗設定（sessionStorage，關頁籤重置） |
| `lst:focus-window-seconds` | Focus 視窗設定（sessionStorage） |

---

## 檔案結構

```
log-filter.js                  # CLI entry + 共用查詢邏輯（被 lib/ 重用）
lib/
  server.js                    # HTTP server，定義所有 /api/* route
  grafana-query.js             # runGrafanaQuery / runGrafanaQuerySafe + _row_id hash
  grafana-login.js             # 帳密 → Grafana /login → 取 grafana_session cookie
  schema-introspect.js         # 純函式：rows → {fields: [{...}]}
  aggregate.js                 # 純函式：rows + group_by → {groups: [...]}
  patterns.js                  # 純函式：rows → {patterns: [...]} (message normalize + 分群)
  api-schema.js                # wrapData / wrapError + ERROR_CODES enum
web/
  index.html                   # Web UI（單檔含 inline CSS）
  app.js                       # UI 邏輯（fetch / render / chip / picker / history / patterns / trace）
log-filter.config.json         # 設定檔（git-ignored：含 cookie / url / logSources）
grafana-request.example.json   # BigQuery SQL 模板範例
```