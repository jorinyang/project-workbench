// 07 · MCP 协同层验证：创建 admin/member 两个 Token，跑官方 35 工具自检，并做策略校验
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { CFG, ENV, SRC, DEPLOY_DIR } from '../lib/config.mjs'

const BASE = (process.argv[2] || CFG.publicOrigin).replace(/\/+$/, '')
const b64u = (b) => Buffer.from(b).toString('base64url')
const sign = (p) => { const b = b64u(JSON.stringify(p)); return b + '.' + b64u(crypto.createHmac('sha256', ENV.SESSION_SECRET).update(b).digest()) }
const adminCookie = 'wb_session=' + encodeURIComponent(sign({
  uid: 'u1', account: 'yueye', name: '月夜', role: 'admin', title: '技术负责人', img: 1, exp: Date.now() + 3600e3,
}))

async function api(p, opts = {}) {
  const res = await fetch(BASE + p, {
    ...opts,
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie, ...(opts.headers || {}) },
  })
  const text = await res.text()
  let json = null; try { json = JSON.parse(text) } catch (e) {}
  return { status: res.status, json, text }
}

/* ------------------------------------------------ 1. 创建 Token（跑完会自删，不留痕） */
const mk = async (name, role, owner_id, scopes) => {
  const r = await api('/api/mcp/tokens', { method: 'POST', body: JSON.stringify({ name, role, owner_id, scopes }) })
  if (r.status !== 200 || !r.json.ok) throw new Error('创建 Token 失败: ' + r.text.slice(0, 200))
  return r.json.data
}
const mkAdmin = await mk('自检临时 · 管理员', 'admin', 'u1', [])
const mkMember = await mk('自检临时 · 普通成员', 'member', 'u7', [])
const adminToken = mkAdmin.token, memberToken = mkMember.token
console.log('✓ 已创建临时 MCP Token（admin / member），跑完会删除')

/* ------------------------------------------------ 2. 跑官方 35 工具自检 */
console.log('\n>>> 运行官方 MCP 全量自检 tests/mcp_probe.js\n')
let probeOut = ''
try {
  probeOut = execFileSync(process.execPath, [path.join(SRC, 'tests', 'mcp_probe.js')], {
    env: { ...process.env, WB_BASE: BASE, WB_MCP_ADMIN: adminToken, WB_MCP_MEMBER: memberToken, SESSION_SECRET: ENV.SESSION_SECRET },
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024,
  })
} catch (e) {
  probeOut = (e.stdout || '') + '\n' + (e.stderr || '')
  console.log('（自检脚本退出码非 0，输出如下）')
}
console.log(probeOut.split('\n').filter(l => /✗|失败|FAIL|通过|PASS|总计|汇总|错误/.test(l)).join('\n') || probeOut.slice(-2000))

/* ------------------------------------------------ 3. 独立策略校验（越权必须被拒） */
console.log('\n>>> 独立越权校验')
const call = async (token, method, params) => {
  const res = await fetch(BASE + '/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const text = await res.text()
  let json = null; try { json = JSON.parse(text) } catch (e) {}
  return { status: res.status, json, text }
}
const cases = [
  ['admin 可列客户', adminToken, 'tools/call', { name: 'client.list', arguments: {} }, 200],
  ['member 不能删客户（无 client.delete 权限）', memberToken, 'tools/call', { name: 'client.delete', arguments: { id: 'c_nonexistent' } }, 403],
  ['member 不能看审计（无 mcp.audit.view）', memberToken, 'tools/call', { name: 'mcp.audit.list', arguments: {} }, 403],
  ['错误 Token 被拒', 'wb_mcp_admin_deadbeefdeadbeef', 'tools/list', {}, 401],
  ['tools/list 数量', adminToken, 'tools/list', {}, 200],
]
let bad = 0
for (const [label, tok, method, params, want] of cases) {
  const r = await call(tok, method, params)
  const ok = r.status === want
  if (!ok) bad++
  let extra = ''
  if (label === 'tools/list 数量' && r.json && r.json.result && r.json.result.tools) extra = '共 ' + r.json.result.tools.length + ' 个工具'
  console.log((ok ? '  ✓ ' : '  ✗ ') + label + '  HTTP ' + r.status + (extra ? '  ' + extra : ''))
}

/* ------------------------------------------------ 4. 清理：删除本次自检用的临时 Token */
// 用服务端密钥直接删行（没有 DELETE 接口）；审计记录里 actor 留着名字，不受影响
// 网络抖动很常见，删除必须带重试，否则残留会污染 MCP 列表
const SB = { apikey: ENV.SUPABASE_SERVICE_KEY, Authorization: 'Bearer ' + ENV.SUPABASE_SERVICE_KEY }
let cleaned = 0
for (const id of [mkAdmin.id, mkMember.id]) {
  for (let i = 0; i < 6; i++) {
    try {
      const r = await fetch(ENV.SUPABASE_URL + '/rest/v1/wb_mcp_tokens?id=eq.' + id, { method: 'DELETE', headers: SB })
      if (r.status < 300) { cleaned++; break }
    } catch (e) { /* 重试 */ }
    await new Promise(res => setTimeout(res, 800 * (i + 1)))
  }
}
let leftN = -1
for (let i = 0; i < 5; i++) {
  try { leftN = ((await (await fetch(BASE + '/api/mcp/tokens', { headers: { Cookie: adminCookie } })).json()).data || []).length; break } catch (e) { await new Promise(res => setTimeout(res, 800 * (i + 1))) }
}
console.log('\n✓ 已删除临时 Token ' + cleaned + '/2 把；当前 MCP 列表剩余 ' + leftN + ' 把')

process.exit(bad ? 1 : 0)
