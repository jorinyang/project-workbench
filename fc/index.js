'use strict';
/* ============================================================================
 * 项目协同工作台 —— 阿里云函数计算 FC 3.0 适配层（内置运行时 nodejs20）
 *
 * 设计要点：
 *  1. server.js 一行不改：本适配层在函数实例内把它作为真实 HTTP 服务跑在
 *     127.0.0.1 上，每个 FC 请求转发过去。这样 Node 原生 HTTP 语义（多值
 *     Set-Cookie、302、二进制响应）100% 保真，不依赖任何 npm 包。
 *  2. 静态资源优先从 OSS 读取（带实例内缓存 + ETag），读不到再回退到函数
 *     内置的 public/。好处：改前端只需传 OSS，不用重发函数。
 *  3. 静态与接口同域，前端零改动（它用的是 credentials:'same-origin'）。
 * ========================================================================== */

const http = require('http');
const net = require('net');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

/* ------------------------------- 配置 ------------------------------------ */
const INTERNAL_PORT = Number(process.env.INTERNAL_PORT || 8081);
const OSS_BUCKET = process.env.STATIC_OSS_BUCKET || '';
const OSS_ENDPOINT = process.env.STATIC_OSS_ENDPOINT || 'oss-cn-hongkong.aliyuncs.com';
const OSS_PREFIX = (process.env.STATIC_OSS_PREFIX || '').replace(/^\/+|\/+$/g, '');
const OSS_AK = process.env.STATIC_OSS_AK || '';
const OSS_SK = process.env.STATIC_OSS_SK || '';
// 静态对象以 public-read 上传，因此默认走匿名读取，函数内不存放任何长期密钥。
// 只有显式提供 AK/SK 时才改用签名读取。
const OSS_ENABLED = !!OSS_BUCKET;
const CACHE_TTL_MS = Number(process.env.STATIC_CACHE_TTL || 60) * 1000;

/* --------------------- 1. 在实例内拉起真实 Node 服务 ---------------------- */
process.env.HOST = '127.0.0.1';
process.env.PORT = String(INTERNAL_PORT);
require('./server.js');

let readyPromise = null;
function ensureReady() {
  if (!readyPromise) {
    readyPromise = new Promise((resolve, reject) => {
      const t0 = Date.now();
      const tick = () => {
        const s = net.connect(INTERNAL_PORT, '127.0.0.1');
        s.on('connect', () => { s.destroy(); resolve(); });
        s.on('error', () => {
          s.destroy();
          if (Date.now() - t0 > 15000) return reject(new Error('internal server not ready'));
          setTimeout(tick, 50);
        });
      };
      tick();
    });
  }
  return readyPromise;
}

/* --------------------------- 2. OSS 只读读取 ----------------------------- */
function ossAuth(method, key) {
  const date = new Date().toUTCString();
  const resource = '/' + OSS_BUCKET + '/' + key;
  const sts = [method, '', '', date].join('\n') + '\n' + resource;
  const sig = crypto.createHmac('sha1', OSS_SK).update(sts, 'utf8').digest('base64');
  return { date, auth: `OSS ${OSS_AK}:${sig}` };
}

async function ossGet(key, ifNoneMatch) {
  const url = `https://${OSS_BUCKET}.${OSS_ENDPOINT}/${key.split('/').map(encodeURIComponent).join('/')}`;
  const headers = {};
  if (OSS_AK && OSS_SK) {
    const { date, auth } = ossAuth('GET', key);
    headers.Date = date; headers.Authorization = auth;
  }
  if (ifNoneMatch) headers['If-None-Match'] = ifNoneMatch;
  const res = await fetch(url, { headers });
  if (res.status === 404 || res.status === 403) return { miss: true, status: res.status };
  if (res.status === 304) return { notModified: true, etag: res.headers.get('etag') };
  if (!res.ok) return { miss: true, status: res.status };
  return {
    buf: Buffer.from(await res.arrayBuffer()),
    type: res.headers.get('content-type') || '',
    etag: res.headers.get('etag') || '',
  };
}

/* ------------------------------ 3. 静态缓存 ------------------------------ */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};
const cache = new Map(); // key -> {buf, type, etag, exp}

const isStatic = (method, p) =>
  (method === 'GET' || method === 'HEAD') && !p.startsWith('/api/') && !p.startsWith('/auth/') && p !== '/mcp';

function localFile(p) {
  const file = (p === '/' || p === '/login') ? 'index.html' : p.replace(/^\//, '');
  const base = path.join(__dirname, 'public');
  const fp = path.join(base, file);
  if (!fp.startsWith(base)) return null;
  try { return fs.statSync(fp).isFile() ? fp : null; } catch (e) { return null; }
}

async function serveStatic(p, reqHeaders) {
  const key = (OSS_PREFIX ? OSS_PREFIX + '/' : '') +
    ((p === '/' || p === '/login') ? 'index.html' : p.replace(/^\//, ''));
  const inm = reqHeaders['if-none-match'] || '';
  const ext = path.extname(key).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const ttl = ext === '.html' ? Math.min(CACHE_TTL_MS, 30000) : CACHE_TTL_MS;

  let hit = cache.get(key);
  if (hit && hit.exp > Date.now()) {
    diag.ossHits++;
    if (inm && hit.etag && inm === hit.etag) return { statusCode: 304, headers: { ETag: hit.etag }, body: '', isBase64Encoded: false };
    return { statusCode: 200, headers: staticHeaders(hit.type || type, hit.etag), body: hit.buf.toString('base64'), isBase64Encoded: true };
  }

  if (OSS_ENABLED) {
    const t0 = Date.now();
    try {
      const r = await ossGet(key, '');
      diag.lastOssMs = Date.now() - t0;
      if (r.buf) {
        diag.ossMisses++;
        const etag = r.etag || '"' + crypto.createHash('md5').update(r.buf).digest('hex') + '"';
        cache.set(key, { buf: r.buf, type: r.type, etag, exp: Date.now() + ttl });
        if (inm && inm === etag) return { statusCode: 304, headers: { ETag: etag }, body: '', isBase64Encoded: false };
        return { statusCode: 200, headers: staticHeaders(r.type || type, etag), body: r.buf.toString('base64'), isBase64Encoded: true };
      }
    } catch (e) {
      console.error('[static] OSS 读取失败，回退内置文件:', key, e.message);
    }
  }
  return null; // 回退：交给内置 server（它读 __dirname/public）
}

function staticHeaders(type, etag) {
  const h = { 'Content-Type': type, 'Cache-Control': 'no-cache' };
  if (etag) h.ETag = etag;
  return h;
}

/* --------------------------- 4. 请求/响应转换 ---------------------------- */
function parseEvent(event) {
  let e = event;
  if (Buffer.isBuffer(e)) { try { e = JSON.parse(e.toString('utf8')); } catch (_) { e = {}; } }
  else if (typeof e === 'string') { try { e = JSON.parse(e); } catch (_) { e = {}; } }
  if (!e || typeof e !== 'object') e = {};
  const headers = {};
  for (const k of Object.keys(e.headers || {})) headers[String(k).toLowerCase()] = e.headers[k];
  const rc = e.requestContext || {};
  const httpInfo = rc.http || {};
  const method = (httpInfo.method || e.httpMethod || 'GET').toUpperCase();
  const rawPath = e.rawPath || httpInfo.path || '/';
  const qp = e.queryParameters || {};
  const qs = Object.keys(qp).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(qp[k])).join('&');
  let body = e.body;
  if (body && e.isBase64Encoded) body = Buffer.from(body, 'base64');
  // GET/HEAD 不能带 body；空字符串一律视为无 body，否则 Node fetch 会直接报错
  if (body === undefined || body === null || body === '' ||
      (Buffer.isBuffer(body) && body.length === 0) ||
      method === 'GET' || method === 'HEAD') body = undefined;
  const host = headers.host || rc.domainName || '';
  // 真实来源 IP：函数计算不一定会写进 x-forwarded-for，另外两个位置兜一下，
  // 否则登录追踪里 ip 一栏永远是空的，没法分辨「谁在什么时候试过」
  const ip = headers['x-forwarded-for'] || httpInfo.sourceIp || e.clientIp || rc.sourceIp || '';
  return { method, rawPath, qs, headers, body, host, ip };
}

const HOP_BY_HOP = new Set(['host', 'connection', 'content-length', 'keep-alive', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'proxy-authorization', 'proxy-authenticate', 'accept-encoding']);

async function forward(ev) {
  await ensureReady();
  const url = `http://127.0.0.1:${INTERNAL_PORT}${ev.rawPath}${ev.qs ? '?' + ev.qs : ''}`;
  const headers = {};
  for (const k of Object.keys(ev.headers)) if (!HOP_BY_HOP.has(k)) headers[k] = ev.headers[k];
  // server.js 用 x-forwarded-* 还原外部 origin（钉钉 OAuth 回调地址依赖它）
  headers['x-forwarded-host'] = ev.host;
  headers['x-forwarded-proto'] = 'https';
  headers['x-real-ip'] = (ev.headers['x-forwarded-for'] || ev.ip || '').split(',')[0].trim() || '';

  const res = await fetch(url, { method: ev.method, headers, body: ev.body, redirect: 'manual' });
  const buf = Buffer.from(await res.arrayBuffer());
  const outHeaders = {};
  for (const [k, v] of res.headers) {
    const lk = k.toLowerCase();
    if (HOP_BY_HOP.has(lk) || lk === 'content-encoding' || lk === 'set-cookie') continue;
    outHeaders[k] = v;
  }

  // ---- 多值 Set-Cookie 的兼容处理 ----
  // 函数计算 3.0 的 HTTP 触发器，一个响应头名只能出一个值：
  //   传数组 → 被 JSON.stringify 成一整条，浏览器解析出的 cookie 名是 `["wb_session`，直接丢弃；
  //   换行/逗号拼接 → 被压成一行，同样不生效。
  // 但实测发现「键名大小写不同」会被当作不同的响应头分别下发，所以用大小写变体承载第 2、3 条。
  // 关键顺序：数组里第一条（会话 Cookie）永远放在标准的 Set-Cookie 上，
  // 即使将来这条变通失效，丢的也只是附加 Cookie（如清理待绑定会话），登录不受影响。
  const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  if (cookies.length) {
    const KEYS = ['Set-Cookie', 'set-cookie', 'SET-COOKIE', 'Set-cookie', 'sEt-CoOkIe'];
    cookies.slice(0, KEYS.length).forEach((c, i) => { outHeaders[KEYS[i]] = c; });
    if (cookies.length > KEYS.length) console.error('[forward] Set-Cookie 条数超出可承载上限:', cookies.length);
  }
  return { statusCode: res.status, headers: outHeaders, body: buf.toString('base64'), isBase64Encoded: true };
}

/* ------------------------------- 5. 入口 --------------------------------- */
const BOOT_AT = Date.now();
const diag = { requests: 0, coldServed: 0, lastOssMs: 0, ossHits: 0, ossMisses: 0, lastForwardMs: 0, errors: 0 };

function health() {
  return {
    ok: true,
    uptimeMs: Date.now() - BOOT_AT,
    requests: diag.requests,
    cold: diag.coldServed === 1,
    static: {
      source: OSS_ENABLED ? 'oss' : 'local',
      bucket: OSS_ENABLED ? OSS_BUCKET + '/' + OSS_PREFIX : null,
      cachedKeys: cache.size,
      ossHits: diag.ossHits,
      ossMisses: diag.ossMisses,
      lastOssMs: diag.lastOssMs,
      lastForwardMs: diag.lastForwardMs,
    },
    internalReady: !!(readyPromise),
    node: process.version,
    errors: diag.errors,
    region: process.env.FC_REGION || '',
  };
}

exports.handler = async (event, context) => {
  const ev = parseEvent(event);
  diag.requests++;
  if (diag.requests === 1) diag.coldServed = 1;

  // 运维自检端点（不经过后端，便于排查冷启动/OSS 连通性）
  if (ev.rawPath === '/__health') {
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      body: JSON.stringify(health()), isBase64Encoded: false,
    };
  }

  const t0 = Date.now();
  try {
    if (isStatic(ev.method, ev.rawPath)) {
      const r = await serveStatic(ev.rawPath, ev.headers);
      if (r) return r;
    }
    const f = await forward(ev);
    diag.lastForwardMs = Date.now() - t0;
    return f;
  } catch (err) {
    diag.errors++;
    console.error('[handler]', err && err.stack || err);
    return {
      statusCode: 502,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ ok: false, error: 'edge error: ' + (err && err.message || String(err)) }),
      isBase64Encoded: false,
    };
  }
};

/* 本地自测：node index.js 后访问 http://127.0.0.1:9000 */
if (require.main === module) {
  const LPORT = Number(process.env.LOCAL_TEST_PORT || 9000);
  http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const r = await exports.handler({
      rawPath: req.url.split('?')[0], queryParameters: Object.fromEntries(new URL(req.url, 'http://x').searchParams),
      headers: req.headers, method: req.method, body: Buffer.concat(chunks).toString('utf8'),
      isBase64Encoded: false, requestContext: { domainName: '127.0.0.1:' + LPORT, http: { method: req.method, path: req.url.split('?')[0] } },
    }, {});
    res.writeHead(r.statusCode, r.headers);
    res.end(r.isBase64Encoded ? Buffer.from(r.body, 'base64') : r.body);
  }).listen(LPORT, () => console.log('FC adapter local test on http://127.0.0.1:' + LPORT));
}
