// 18 · MCP 握手合规性验证
//   ① 用真正的 MCP 客户端 SDK 跑完整握手（initialize → notifications/initialized → tools/list → tools/call）
//   ② 再逐条核对协议细节：通知回 202、未知 method 回 -32601、GET+SSE 回 405
// 背景：千问办公与 WorkBuddy 都连不上，根因都是服务端没处理 notifications/initialized
//        （回了 400，客户端判定握手失败；WorkBuddy 还会因此退回 SSE，再报「期望 text/event-stream」）
import crypto from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { ENV, CFG } from '../lib/config.mjs'

const B = CFG.publicOrigin
const EP = B + '/mcp'
const b64u = (b) => Buffer.from(b).toString('base64url')
const sign = (p) => { const b = b64u(JSON.stringify(p)); return b + '.' + b64u(crypto.createHmac('sha256', ENV.SESSION_SECRET).update(b).digest()) }
const ck = 'wb_session=' + encodeURIComponent(sign({ uid: 'u1', account: 'yueye', name: '月夜', role: 'admin', title: '技术负责人', img: 1, exp: Date.now() + 3600e3 }))
const SB = { apikey: ENV.SUPABASE_SERVICE_KEY, Authorization: 'Bearer ' + ENV.SUPABASE_SERVICE_KEY }

let pass = 0, fail = 0
const ck2 = (l, c, d) => { c ? (pass++, console.log('  ✓ ' + l + (d ? '  ' + d : ''))) : (fail++, console.log('  ✗ ' + l + '  ' + (d || ''))) }

// 建一把临时 Token
const mk = await (await fetch(B + '/api/mcp/tokens', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ck }, body: JSON.stringify({ name: '__握手验证临时__', role: 'admin', owner_id: 'u1', scopes: [] }) })).json()
const TK = mk.data.token
const H = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer ' + TK }
const post = async (body, extra = {}) => {
  const r = await fetch(EP, { method: 'POST', headers: { ...H, ...extra }, body: JSON.stringify(body) })
  const t = await r.text()
  return { status: r.status, ct: r.headers.get('content-type'), len: t.length, text: t, json: (() => { try { return JSON.parse(t) } catch (e) { return null } })() }
}

/* ---------------- 1. 用真实 MCP 客户端 SDK 跑完整握手 ---------------- */
console.log('[1] 真实 MCP 客户端 SDK 完整握手（这才是客户端实际走的路）')
{
  const candidates = [
    'C:/Users/Aorus/.dsh/profiles/node_modules/@modelcontextprotocol/client/dist/index.mjs',
    'D:/deepseek-harness/node_modules/.pnpm/@modelcontextprotocol+client@2.0.0/node_modules/@modelcontextprotocol/client/dist/index.mjs',
  ]
  let mod = null, used = ''
  for (const c of candidates) {
    try { mod = await import(pathToFileURL(c).href); used = c; break } catch (e) { /* 换下一个 */ }
  }
  if (!mod) ck2('加载 MCP 客户端 SDK', false, '两个候选路径都加载失败')
  else {
    console.log('    SDK: ' + used.replace(/.*node_modules\//, ''))
    const { Client, StreamableHTTPClientTransport } = mod
    ck2('SDK 导出 Client 与 StreamableHTTPClientTransport', !!(Client && StreamableHTTPClientTransport), Object.keys(mod).slice(0, 8).join(','))

    // 先试 Header 鉴权（推荐姿势）
    let connected = false, how = ''
    const attempts = [
      ['Authorization Header', () => new StreamableHTTPClientTransport(new URL(EP), { requestInit: { headers: { Authorization: 'Bearer ' + TK } } })],
      ['URL 查询参数 ?token=', () => new StreamableHTTPClientTransport(new URL(EP + '?token=' + TK))],
    ]
    for (const [label, make] of attempts) {
      const client = new Client({ name: 'wb-verify', version: '1.0.0' }, { capabilities: {} })
      try {
        await client.connect(make())
        const tools = await client.listTools()
        const r = await client.callTool({ name: 'task.list', arguments: {} })
        const ok = Array.isArray(tools.tools) && tools.tools.length >= 69 && r && !r.isError
        console.log('    用「' + label + '」连接：' + (ok ? '成功，工具 ' + tools.tools.length + ' 个，task.list 调用正常' : '连上了但结果异常'))
        if (ok) { connected = true; how = label }
        await client.close().catch(() => {})
        if (connected) break
      } catch (e) {
        console.log('    用「' + label + '」连接失败：' + String(e.message).slice(0, 160))
        await client.close().catch(() => {})
      }
    }
    ck2('真实 MCP 客户端能完成完整握手并调通工具', connected, how ? '走的是 ' + how : '两种鉴权方式都失败')

    // 顺带验证：通知这一步确实被 SDK 走了（断开前不该报错）
    if (connected) {
      const c2 = new Client({ name: 'wb-verify2', version: '1.0.0' }, { capabilities: {} })
      try {
        await c2.connect(new StreamableHTTPClientTransport(new URL(EP), { requestInit: { headers: { Authorization: 'Bearer ' + TK } } }))
        ck2('二次连接也稳定（说明通知阶段没被拒）', true, '')
        await c2.close()
      } catch (e) { ck2('二次连接也稳定', false, String(e.message).slice(0, 140)) }
    }
  }
}

/* ---------------- 2. 协议细节逐条核对 ---------------- */
console.log('\n[2] 协议细节')
{
  const init = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe', version: '0' } } })
  ck2('initialize → 200 且带 protocolVersion', init.status === 200 && init.json && init.json.result && init.json.result.protocolVersion === '2024-11-05', init.status + ' ' + (init.json && init.json.result && init.json.result.protocolVersion))

  // 关键修复点：通知必须回 202 + 空 body
  const n1 = await post({ jsonrpc: '2.0', method: 'notifications/initialized' })
  ck2('notifications/initialized → 202 且 body 为空', n1.status === 202 && n1.len === 0, 'status=' + n1.status + ' len=' + n1.len)
  const n2 = await post({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } })
  ck2('其它 notifications/* 也回 202', n2.status === 202 && n2.len === 0, 'status=' + n2.status)
  const n3 = await post({ jsonrpc: '2.0', method: 'logging/setLevel', params: { level: 'info' } })
  ck2('无 id 的普通请求也按通知处理（202）', n3.status === 202, 'status=' + n3.status)

  const ping = await post({ jsonrpc: '2.0', id: 2, method: 'ping' })
  ck2('ping → 200 且 result 为空对象', ping.status === 200 && ping.json && ping.json.result && Object.keys(ping.json.result).length === 0, ping.status + ' ' + JSON.stringify(ping.json && ping.json.result))

  const tl = await post({ jsonrpc: '2.0', id: 3, method: 'tools/list' })
  ck2('tools/list → 200 且工具齐全（69 起）', tl.status === 200 && tl.json.result.tools.length >= 69, tl.status + ' ' + (tl.json && tl.json.result && tl.json.result.tools.length))

  // 未知 method 必须是标准 JSON-RPC 错误对象（而不是自定义 ok:false + 4xx）
  const un = await post({ jsonrpc: '2.0', id: 4, method: 'resources/list' })
  const isStdErr = un.status === 200 && un.json && un.json.error && un.json.error.code === -32601
  ck2('未知 method → 200 + JSON-RPC -32601（不再回 4xx 判死连接）', isStdErr, un.status + ' ' + JSON.stringify(un.json).slice(0, 120))

  // GET：明确要 SSE 的应拿到 405（规范允许），而不是 200 JSON
  const g1 = await fetch(EP, { headers: { Accept: 'text/event-stream' } })
  ck2('GET 带 Accept: text/event-stream → 405（告诉客户端本服务不提供 SSE 流）', g1.status === 405, g1.status + ' allow=' + (g1.headers.get('allow') || '-'))
  const g2 = await fetch(EP)
  ck2('GET 不带 SSE 期望 → 仍回自述信息，便于排障', g2.status === 200 && (await g2.json()).data.server === 'project-workbench-mcp', g2.status + '')

  // 鉴权仍然生效
  const noTok = await fetch(EP, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) })
  ck2('通知也必须带 Token（无 Token 仍 401）', noTok.status === 401, noTok.status + '')
}

/* ---------------- 3. 清理 ---------------- */
for (let i = 0; i < 6; i++) { try { await fetch(ENV.SUPABASE_URL + '/rest/v1/wb_mcp_tokens?id=eq.' + mk.data.id, { method: 'DELETE', headers: SB }); break } catch (e) { await new Promise(r => setTimeout(r, 800)) } }
console.log('\n（验证用临时 Token 已删除）')
console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项')
process.exit(fail ? 1 : 0)
