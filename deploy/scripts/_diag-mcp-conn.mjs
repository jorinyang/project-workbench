// MCP 连接诊断：DNS → TCP/TLS → 握手 → 协议层（含 SSE 探测与冷启动耗时）
import dns from 'node:dns/promises'
import tls from 'node:tls'
import { ENV, CFG } from '../lib/config.mjs'

const HOST = new URL(CFG.publicOrigin).hostname
const EP = CFG.publicOrigin + '/mcp'
const out = (s) => console.log(s)
const time = async (label, fn) => {
  const t0 = Date.now()
  try { const r = await fn(); out('  ' + label.padEnd(46) + (Date.now() - t0) + 'ms  ' + (r === undefined ? '' : r)) }
  catch (e) { out('  ' + label.padEnd(46) + (Date.now() - t0) + 'ms  ✗ ' + e.message) }
}

out('=== 1. DNS 解析 ===')
{
  const r1 = new dns.Resolver(); r1.setServers(['223.5.5.5', '119.29.29.29'])   // 国内公共 DNS
  const r2 = new dns.Resolver(); r2.setServers(['8.8.8.8', '1.1.1.1'])          // 国外公共 DNS
  await time('阿里/腾讯 DNS 解析 CNAME', async () => (await r1.resolveCname(HOST)).join(','))
  await time('国外 DNS 解析 CNAME', async () => (await r2.resolveCname(HOST)).join(','))
  await time('阿里/腾讯 DNS 解析 A', async () => (await r1.resolve4(HOST)).join(','))
  await time('系统解析 A', async () => (await dns.resolve4(HOST)).join(','))
}

out('\n=== 2. TCP + TLS ===')
await time('TLS 握手（含证书）', () => new Promise((res, rej) => {
  const s = tls.connect({ host: HOST, port: 443, servername: HOST, timeout: 20000 }, () => {
    const c = s.getPeerCertificate(); res('有效期至 ' + c.valid_to); s.end()
  })
  s.on('timeout', () => { s.destroy(); rej(new Error('TLS 握手超时')) })
  s.on('error', rej)
}))

out('\n=== 3. HTTP 层 ===')
await time('GET /（首页）', async () => (await fetch(CFG.publicOrigin + '/')).status + '')
await time('GET /__health', async () => {
  const j = await (await fetch(CFG.publicOrigin + '/__health')).json()
  return 'uptime=' + j.uptimeMs + 'ms requests=' + j.requests + ' errors=' + j.errors + ' internalReady=' + j.internalReady
})

out('\n=== 4. MCP 协议层 ===')
const mcpHeaders = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
await time('POST /mcp initialize（不带 Token，期望 401）', async () => {
  const r = await fetch(EP, { method: 'POST', headers: mcpHeaders, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'diag', version: '1' } } }) })
  return r.status + ' ' + (await r.text()).slice(0, 60)
})
await time('GET /mcp（有些客户端会当 SSE 流来读）', async () => {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000)
  try {
    const r = await fetch(EP, { headers: { Accept: 'text/event-stream' }, signal: ctl.signal })
    const body = await r.text()
    return r.status + ' ct=' + r.headers.get('content-type') + ' len=' + body.length + ' ' + body.slice(0, 80)
  } finally { clearTimeout(t) }
})
await time('OPTIONS /mcp', async () => {
  const r = await fetch(EP, { method: 'OPTIONS' })
  return r.status + ' allow=' + (r.headers.get('allow') || '-')
})

out('\n=== 5. 带 Token 的完整握手 ===')
const b64u = (b) => Buffer.from(b).toString('base64url')
const crypto = await import('node:crypto')
const sign = (p) => { const b = b64u(JSON.stringify(p)); return b + '.' + b64u(crypto.createHmac('sha256', ENV.SESSION_SECRET).update(b).digest()) }
const ck = 'wb_session=' + encodeURIComponent(sign({ uid: 'u1', account: 'yueye', name: '月夜', role: 'admin', title: '技术负责人', img: 1, exp: Date.now() + 3600e3 }))
const mk = await (await fetch(CFG.publicOrigin + '/api/mcp/tokens', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ck }, body: JSON.stringify({ name: '__诊断临时__', role: 'admin', owner_id: 'u1', scopes: [] }) })).json()
const TK = mk.data.token
const call = (method, params, extra = {}) => fetch(EP, { method: 'POST', headers: { ...mcpHeaders, Authorization: 'Bearer ' + TK, ...extra }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })

await time('initialize', async () => { const r = await call('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'diag', version: '1' } }); const j = await r.json(); return r.status + ' protocol=' + j.result.protocolVersion })
await time('tools/list', async () => { const r = await call('tools/list', {}); const j = await r.json(); return r.status + ' tools=' + j.result.tools.length })
await time('tools/call task.list', async () => { const r = await call('tools/call', { name: 'task.list', arguments: {} }); return r.status + '' })
await time('带 MCP-Protocol-Version 头再调一次', async () => { const r = await call('tools/list', {}, { 'MCP-Protocol-Version': '2024-11-05' }); return r.status + '' })

out('\n=== 6. 冷启动（等实例回收后再打）===')
out('  当前实例：' + (await (await fetch(CFG.publicOrigin + '/__health')).json()).uptimeMs + 'ms')
out('  等 300 秒...')
await new Promise(r => setTimeout(r, 300000))
await time('冷启动首次请求 /__health', async () => { const j = await (await fetch(CFG.publicOrigin + '/__health')).json(); return 'uptime=' + j.uptimeMs + 'ms' })
await time('紧随其后 initialize', async () => { const r = await call('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'diag', version: '1' } }); const j = await r.json(); return r.status + ' protocol=' + j.result.protocolVersion })

// 清理
const SB = { apikey: ENV.SUPABASE_SERVICE_KEY, Authorization: 'Bearer ' + ENV.SUPABASE_SERVICE_KEY }
for (let i = 0; i < 5; i++) { try { await fetch(ENV.SUPABASE_URL + '/rest/v1/wb_mcp_tokens?id=eq.' + mk.data.id, { method: 'DELETE', headers: SB }); break } catch (e) { await new Promise(r => setTimeout(r, 800)) } }
out('\n（诊断 Token 已删除）')
