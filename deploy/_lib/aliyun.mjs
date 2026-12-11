// 阿里云 API 客户端（零依赖）：OSS V1 签名 + RPC V1 签名 + ACS3-HMAC-SHA256 签名
// 凭证来源：环境变量 ALIYUN_AK / ALIYUN_SK，缺省回落到 ~/.ossutilconfig
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

function loadCreds() {
  // 优先级：进程环境变量 > deploy/.env.local > ~/.ossutilconfig
  // 换 AccessKey 时只需改 deploy/.env.local 里的 ALIYUN_AK / ALIYUN_SK
  if (process.env.ALIYUN_AK && process.env.ALIYUN_SK) {
    return { ak: process.env.ALIYUN_AK, sk: process.env.ALIYUN_SK, endpoint: process.env.ALIYUN_OSS_ENDPOINT || 'oss-cn-hongkong.aliyuncs.com' }
  }
  const localEnv = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '.env.local')
  try {
    const t = fs.readFileSync(decodeURIComponent(localEnv), 'utf8')
    const g = (k) => (t.match(new RegExp('^' + k + '=(.*)$', 'm')) || [])[1]?.trim()
    if (g('ALIYUN_AK') && g('ALIYUN_SK')) {
      return { ak: g('ALIYUN_AK'), sk: g('ALIYUN_SK'), endpoint: g('ALIYUN_OSS_ENDPOINT') || 'oss-cn-hongkong.aliyuncs.com' }
    }
  } catch (e) { /* 没有本地覆盖，继续回落 */ }
  const cfgPath = path.join(os.homedir(), '.ossutilconfig')
  const txt = fs.readFileSync(cfgPath, 'utf8')
  const get = (k) => (txt.match(new RegExp('^' + k + '=(.*)$', 'm')) || [])[1]?.trim()
  return { ak: get('accessKeyID'), sk: get('accessKeySecret'), endpoint: get('endpoint') || 'oss-cn-hongkong.aliyuncs.com' }
}

export const CREDS = loadCreds()

const md5b64 = (buf) => crypto.createHash('md5').update(buf).digest('base64')
const hmac = (key, data, enc) => crypto.createHmac('sha1', key).update(data, 'utf8').digest(enc)

// ---------------------------------------------------------------- OSS (V1)
/**
 * OSS 请求。bucket 为空则打到 region 级 endpoint（ListBuckets 等）。
 * @param {{method?:string,bucket?:string,key?:string,subresource?:string,query?:Record<string,string|number>,headers?:Record<string,string>,body?:string|Buffer,endpoint?:string}} o
 */
export async function oss(o = {}) {
  const { method = 'GET', bucket = '', key = '', subresource = '', query = {}, headers = {}, body = '' } = o
  const endpoint = o.endpoint || CREDS.endpoint
  const host = bucket ? `${bucket}.${endpoint}` : endpoint
  const canonicalKey = key ? '/' + key.replace(/^\/+/, '') : '/'
  const canonicalResource = (bucket ? '/' + bucket : '') + canonicalKey +
    (subresource ? '?' + subresource : '')

  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body || '', 'utf8')
  const h = { ...headers }
  if (buf.length) {
    h['Content-MD5'] = md5b64(buf)
    h['Content-Length'] = String(buf.length)
  }
  const date = new Date().toUTCString()
  h['Date'] = date
  h['Host'] = host

  const ossHeaders = Object.keys(h).filter(k => /^x-oss-/i.test(k)).sort()
    .map(k => k.toLowerCase() + ':' + String(h[k]).trim() + '\n').join('')
  const contentType = h['Content-Type'] || ''
  const stringToSign = [method, h['Content-MD5'] || '', contentType, date].join('\n') + '\n' + ossHeaders + canonicalResource
  const sig = crypto.createHmac('sha1', CREDS.sk).update(stringToSign, 'utf8').digest('base64')
  const authHeaders = { ...h, Authorization: `OSS ${CREDS.ak}:${sig}` }

  const qs = Object.keys(query).length
    ? '?' + Object.entries(query).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')
    : ''
  const url = `https://${host}${canonicalKey === '/' ? '' : canonicalKey}${qs}`
  const res = await fetch(url, { method, headers: authHeaders, body: buf.length ? buf : undefined })
  const text = await res.text()
  return { status: res.status, ok: res.ok, headers: Object.fromEntries(res.headers), text }
}

// ---------------------------------------------------------------- RPC (V1) — FC 2.0 / DNS / 等
const pe = (s) => encodeURIComponent(s).replace(/\+/g, '%20').replace(/\*/g, '%2A').replace(/%7E/g, '~')

export async function rpc(host, action, version, params = {}, opts = {}) {
  const p = {
    Action: action, Version: version, Format: 'JSON',
    AccessKeyId: CREDS.ak, SignatureMethod: 'HMAC-SHA1', SignatureVersion: '1.0',
    SignatureNonce: crypto.randomUUID(), Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    ...params,
  }
  const canonical = Object.keys(p).sort().map(k => `${pe(k)}=${pe(String(p[k]))}`).join('&')
  const stringToSign = `${opts.method || 'GET'}&${pe('/')}&${pe(canonical)}`
  p.Signature = hmac(CREDS.sk + '&', stringToSign, 'base64')
  const endpoint = opts.endpoint || host
  const url = `https://${endpoint}/?` + Object.keys(p).map(k => `${pe(k)}=${pe(String(p[k]))}`).join('&')
  const res = await fetch(url, { method: opts.method || 'GET' })
  const text = await res.text()
  let json = null; try { json = JSON.parse(text) } catch {}
  return { status: res.status, ok: res.ok, json, text }
}

// ---------------------------------------------------------------- ACS3-HMAC-SHA256 — FC 3.0
async function fetchRetry(url, opts, tries = 5) {
  let last
  for (let i = 0; i < tries; i++) {
    try { return await fetch(url, opts) } catch (e) {
      last = e
      if (i < tries - 1) await new Promise(r => setTimeout(r, 800 * (i + 1)))
    }
  }
  throw last
}

export async function acs3(method, host, uri, { query = {}, headers = {}, body = '' } = {}) {
  const payload = typeof body === 'string' ? body : JSON.stringify(body || {})
  const payloadHash = crypto.createHash('sha256').update(payload, 'utf8').digest('hex')
  const date = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
  const nonce = crypto.randomUUID()

  const h = {
    host, 'x-acs-action': headers['x-acs-action'], 'x-acs-version': headers['x-acs-version'],
    'x-acs-date': date, 'x-acs-signature-nonce': nonce,
    'x-acs-content-sha256': payloadHash,
    ...(payload ? { 'content-type': 'application/json' } : {}),
    ...headers,
  }
  const signedHeaderKeys = Object.keys(h).map(k => k.toLowerCase()).sort()
  const signedHeaders = signedHeaderKeys.join(';')
  const canonicalHeaders = signedHeaderKeys.map(k => `${k}:${String(h[Object.keys(h).find(x => x.toLowerCase() === k)] ?? '').trim()}`).join('\n') + '\n'
  const canonicalQuery = Object.keys(query).sort().map(k => `${pe(k)}=${pe(String(query[k]))}`).join('&')
  const canonicalRequest = [method, uri, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join('\n')
  const stringToSign = 'ACS3-HMAC-SHA256\n' + crypto.createHash('sha256').update(canonicalRequest, 'utf8').digest('hex')
  const sig = crypto.createHmac('sha256', CREDS.sk).update(stringToSign, 'utf8').digest('hex')

  const finalHeaders = {
    ...h, Authorization: `ACS3-HMAC-SHA256 Credential=${CREDS.ak},SignedHeaders=${signedHeaders},Signature=${sig}`,
  }
  delete finalHeaders.host
  const url = `https://${host}${uri}` + (canonicalQuery ? '?' + canonicalQuery : '')
  const res = await fetchRetry(url, { method, headers: finalHeaders, body: payload ? payload : undefined })
  const text = await res.text()
  let json = null; try { json = JSON.parse(text) } catch {}
  return { status: res.status, ok: res.ok, json, text }
}
