'use strict';

const https = require('https');
const http = require('http');
const { URL } = require('url');

function normalizeBaseUrl(url) {
  if (!url) throw new Error('Grafana URL required');
  return url.endsWith('/') ? url.slice(0, -1) : url;
}

function postJson(targetUrl, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    const isHttps = u.protocol === 'https:';
    const lib = isHttps ? https : http;
    const payload = JSON.stringify(body);

    const req = lib.request(
      {
        hostname: u.hostname,
        port: u.port || (isHttps ? 443 : 80),
        path: `${u.pathname}${u.search}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );

    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

function extractGrafanaSessionCookie(setCookieHeader) {
  if (!setCookieHeader) return null;
  const headers = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];

  for (const header of headers) {
    const match = /grafana_session=([^;]+)/.exec(header);
    if (match) {
      const expiresMatch = /Expires=([^;]+)/i.exec(header);
      const maxAgeMatch = /Max-Age=(\d+)/i.exec(header);
      let expiresAt = null;
      if (maxAgeMatch) {
        expiresAt = new Date(Date.now() + Number(maxAgeMatch[1]) * 1000).toISOString();
      } else if (expiresMatch) {
        expiresAt = new Date(expiresMatch[1]).toISOString();
      } else {
        expiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
      }
      return {
        cookie: `grafana_session=${match[1]}`,
        expiresAt,
      };
    }
  }

  return null;
}

async function loginGrafana(baseUrl, user, password) {
  if (!user || !password) {
    const err = new Error('user (email 或 username) 與 password 必填');
    err.apiCode = 'bad_request';
    throw err;
  }

  const url = `${normalizeBaseUrl(baseUrl)}/login`;
  const response = await postJson(url, { user, password });

  if (response.status === 401 || response.status === 403) {
    const err = new Error('Grafana 登入失敗：帳號或密碼錯誤');
    err.apiCode = 'auth_invalid';
    throw err;
  }

  if (response.status >= 400) {
    const err = new Error(`Grafana 登入失敗 (${response.status}): ${response.text.slice(0, 200)}`);
    err.apiCode = 'upstream_5xx';
    throw err;
  }

  const session = extractGrafanaSessionCookie(response.headers['set-cookie']);
  if (!session) {
    const err = new Error('Grafana 回應沒有 grafana_session cookie');
    err.apiCode = 'auth_invalid';
    throw err;
  }

  return session;
}

module.exports = { loginGrafana, extractGrafanaSessionCookie };
