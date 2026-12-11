// 12 · 「我的 MCP 接入」自助链路验证
// 覆盖：页面可见性、按权限收敛的工具清单、自助领取 Token、Token 真实可用、越权被拦、
//       重新生成使旧 Token 失效、管理员侧能看到归属人
import crypto from 'node:crypto'
import { ENV, CFG } from '../lib/config.mjs'

const B = CFG.publicOrigin
const b64u = (b) => Buffer.from(b).toString('base64url')
const sign = (p) => { const b = b64u(JSON.stringify(p)); return b + '.' + b64u(crypto.createHmac('sha256', ENV.SESSION_SECRET).update(b).digest()) }
const sess = (u) => 'wb_session=' + encodeURIComponent(sign({ uid: u.id, account: u.account, name: u.name, role: u.role, title: u.title || '', img: 1, exp: Date.now() + 3600e3 }))

const U7 = { id: 'u7', account: 'taohua', name: '桃花', role: 'member', title: '技术工程师/讲师' }   // 普通成员
const U4 = { id: 'u4', account: 'mulan', name: '木兰', role: 'admin', title: '业务决策者/讲师' }     // 管理员
const U1 = { id: 'u1', account: 'yueye', name: '月夜', role: 'admin', title: '技术负责人' }          // 管理员（仅用于查列表）

let pass = 0, fail = 0
const ck = (l, c, d) => { c ? (pass++, console.log('  ✓ ' + l + (d ? '  ' + d : ''))) : (fail++, console.log('  ✗ ' + l + '  ' + (d || ''))) }

const jget = async (p, u) => (await (await fetch(B + p, { headers: { Cookie: sess(u) } })).json())
const mcpCall = async (token, method, params) => {
  const r = await fetch(B + '/mcp', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }),
  })
  const t = await r.text(); let j = null; try { j = JSON.parse(t) } catch (e) {}
  return { status: r.status, json: j, text: t }
}
const created = []

console.log('目标:', B, '\n')

/* ---------- 1. 普通成员也能看到这个页面 ---------- */
console.log('[1] 页面可见性与权限收敛（普通成员 桃花）')
{
  const boot = await jget('/api/bootstrap', U7)
  const d = boot.data
  ck('普通成员可见「MCP 接入」页', (d.allowed_views || []).includes('mcp'), (d.allowed_views || []).join(','))
  ck('普通成员看不到管理后台', !(d.allowed_views || []).includes('admin'), '')
  const m = d.mcp || {}
  ck('bootstrap 带出 MCP 接入信息', Array.isArray(m.tools) && m.tools.length === 35, '工具数 ' + ((m.tools || []).length))
  const ok = (m.tools || []).filter(t => t.allowed)
  const no = (m.tools || []).filter(t => !t.allowed)
  console.log('    可用 ' + ok.length + ' 个，不可用 ' + no.length + ' 个；不可用的缺权限示例：' + no.slice(0, 4).map(t => t.name + '→' + t.need).join(', '))
  ck('按权限区分了可用/不可用', ok.length > 0 && no.length > 0, ok.length + '/' + no.length)
  ck('删除类工具对成员不可用', no.some(t => t.name === 'task.delete'), '')
  ck('读取类工具对成员可用', ok.some(t => t.name === 'task.list'), '')
  ck('管理员专属工具对成员不可用', no.some(t => t.name === 'mcp.rollback'), '')
}

/* ---------- 2. 自助领取 Token ---------- */
console.log('\n[2] 自助领取 Token（不需要管理员介入）')
let tok1 = '', tok2 = ''
{
  const r = await jfetch('/api/my/mcp-access', U7)
  ck('领取成功 200', r.status === 200 && r.json.ok, r.status + ' ' + (r.json && r.json.error || ''))
  tok1 = (r.json.data || {}).token || ''
  created.push(r.json.data && r.json.data.id)
  ck('返回了明文 Token', /^wb_mcp_member_/.test(tok1), tok1.slice(0, 20) + '…')

  const boot = await jget('/api/bootstrap', U7)
  const st = (boot.data.mcp || {}).selfToken
  ck('bootstrap 里能看到自己那把（元数据）', !!(st && st.id), JSON.stringify(st))
  ck('元数据不含明文/哈希', st && !('token' in st) && !('token_hash' in st), Object.keys(st || {}).join(','))
}

/* ---------- 3. 这把 Token 真能用，且严格按权限收敛 ---------- */
console.log('\n[3] 用领到的 Token 调 MCP')
{
  const tl = await mcpCall(tok1, 'tools/list')
  ck('tools/list 通过', tl.status === 200 && tl.json.result.tools.length === 35, tl.status + ' ' + ((tl.json.result || {}).tools || []).length + ' 个工具')
  const init = await mcpCall(tok1, 'initialize')
  ck('认出的角色是 member', init.json.result.role === 'member', init.json.result.role)

  const list = await mcpCall(tok1, 'tools/call', { name: 'task.list', arguments: {} })
  ck('可以读任务（member 有 tasks 权限）', list.status === 200, list.status)

  const del = await mcpCall(tok1, 'tools/call', { name: 'task.delete', arguments: { id: 't1' } })
  ck('不能删任务（member 无 task.delete）→ 403', del.status === 403, del.status + ' ' + (del.json && del.json.error))

  const rb = await mcpCall(tok1, 'tools/call', { name: 'mcp.rollback', arguments: { audit_id: '1' } })
  ck('不能回滚（member 无 mcp.rollback）→ 403', rb.status === 403, rb.status + ' ' + (rb.json && rb.json.error))

  const t1 = await mcpCall(tok1, 'tools/call', { name: 'task.get', arguments: { id: 't1' } })
  const owned = t1.json && t1.json.result && t1.json.result.structuredContent
  ck('t1 归属人是 u7 桃花（这条本来就是他自己的）', owned && owned.owner_id === 'u7', owned && owned.owner_id)
}

/* ---------- 4. 重新生成 → 旧 Token 立即失效 ---------- */
console.log('\n[4] 重新生成：旧的立即失效')
{
  const r = await jfetch('/api/my/mcp-access', U7)
  tok2 = (r.json.data || {}).token || ''
  created.push(r.json.data && r.json.data.id)
  ck('拿到新 Token 且与旧的不同', tok2 && tok2 !== tok1, tok2.slice(0, 20) + '…')

  const oldUse = await mcpCall(tok1, 'tools/list')
  ck('旧 Token 已被停用（401）', oldUse.status === 401, oldUse.status + ' ' + (oldUse.json && oldUse.json.error))
  const newUse = await mcpCall(tok2, 'tools/list')
  ck('新 Token 可用', newUse.status === 200, newUse.status)
}

/* ---------- 5. 管理员侧能看到归属人 ---------- */
console.log('\n[5] 管理员在后台能看到这把 Token 与归属人')
{
  const list = await jget('/api/mcp/tokens', U1)
  const mine = (list.data || []).filter(t => t.owner_id === 'u7' && /自助接入/.test(t.name))
  ck('列表里出现自助 Token', mine.length >= 1, mine.map(t => t.name + '/' + t.owner_name + '/' + (t.active ? '启用' : '停用')).join(' | '))
  ck('归属人显示为桃花', mine.some(t => t.owner_name === '桃花'), '')
  ck('同一个人只留一把启用', mine.filter(t => t.active).length === 1, '启用 ' + mine.filter(t => t.active).length + ' 把')
}

/* ---------- 6. 管理员领自己的也是全权限 ---------- */
console.log('\n[6] 管理员领取（木兰）')
{
  const boot = await jget('/api/bootstrap', U4)
  const m = boot.data.mcp || {}
  ck('管理员工具全部可用', (m.tools || []).every(t => t.allowed), ((m.tools || []).filter(t => t.allowed).length) + '/' + ((m.tools || []).length))
  const r = await jfetch('/api/my/mcp-access', U4)
  const t = (r.json.data || {}).token || ''
  created.push(r.json.data && r.json.data.id)
  ck('管理员 Token 前缀是 admin', /^wb_mcp_admin_/.test(t), t.slice(0, 18) + '…')
  const del = await mcpCall(t, 'tools/call', { name: 'mcp.audit.list', arguments: {} })
  ck('管理员 Token 可查审计', del.status === 200, del.status)
}

/* ---------- 7. 收尾：删除测试产生的 Token（MCP 列表保持干净） ---------- */
console.log('\n[7] 删除测试产生的自助 Token')
{
  const SB = { apikey: ENV.SUPABASE_SERVICE_KEY, Authorization: 'Bearer ' + ENV.SUPABASE_SERVICE_KEY }
  for (const id of created.filter(Boolean)) {
    await fetch(ENV.SUPABASE_URL + '/rest/v1/wb_mcp_tokens?id=eq.' + id, { method: 'DELETE', headers: SB })
  }
  const list = await jget('/api/mcp/tokens', U1)
  const left = (list.data || []).filter(t => created.includes(t.id))
  ck('测试 Token 已全部删除', left.length === 0, '仍残留 ' + left.length + ' 把')
}

async function jfetch(p, u) {
  const r = await fetch(B + p, { method: 'POST', headers: { Cookie: sess(u) } })
  const t = await r.text(); let j = null; try { j = JSON.parse(t) } catch (e) {}
  return { status: r.status, json: j, text: t }
}

console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项')
process.exit(fail ? 1 : 0)
