// 文档断言校验：逐条验证 MCP 接入文档里写的参数语义与行为，避免文档写错
import crypto from 'node:crypto'
import { ENV, CFG } from '../lib/config.mjs'

const BASE = CFG.publicOrigin
const B = BASE + '/mcp'
const b64u = (b) => Buffer.from(b).toString('base64url')
const sign = (p) => { const b = b64u(JSON.stringify(p)); return b + '.' + b64u(crypto.createHmac('sha256', ENV.SESSION_SECRET).update(b).digest()) }
const sess = (u) => 'wb_session=' + encodeURIComponent(sign({ uid: u.id, account: u.account, name: u.name, role: u.role, title: u.title || '', img: 1, exp: Date.now() + 3600e3 }))
const SB = { apikey: ENV.SUPABASE_SERVICE_KEY, Authorization: 'Bearer ' + ENV.SUPABASE_SERVICE_KEY }

// 本脚本自己临时造两把 Token（admin + 普通成员桃花），跑完删掉，不污染 MCP 列表
const mkAdmin = await (await fetch(BASE + '/api/mcp/tokens', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: sess({ id: 'u1', account: 'yueye', name: '月夜', role: 'admin', title: '技术负责人' }) },
  body: JSON.stringify({ name: '__文档断言临时 admin__', role: 'admin', owner_id: 'u1', scopes: [] }),
})).json()
const mkMember = await (await fetch(BASE + '/api/my/mcp-access', {
  method: 'POST', headers: { Cookie: sess({ id: 'u7', account: 'taohua', name: '桃花', role: 'member', title: '技术工程师/讲师' }) },
})).json()
const A = mkAdmin.data.token, M = mkMember.data.token
const TEMP_IDS = [mkAdmin.data.id, mkMember.data.id]
const cleanup = async () => {
  for (const id of TEMP_IDS) {
    for (let i = 0; i < 5; i++) {
      try {
        const r = await fetch(ENV.SUPABASE_URL + '/rest/v1/wb_mcp_tokens?id=eq.' + id, { method: 'DELETE', headers: SB })
        if (r.status < 300) break
      } catch (e) { /* 网络抖动，重试 */ }
      await new Promise(res => setTimeout(res, 1000 * (i + 1)))
    }
  }
  console.log('\n（已删除本脚本的临时 Token）')
}
const created = { projects: [], tasks: [], clients: [] }

async function call(tool, args, tok = A) {
  const r = await fetch(B, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args || {} } }),
  })
  const t = await r.text()
  let j = null; try { j = JSON.parse(t) } catch (e) {}
  let data = j && j.result && j.result.structuredContent
  // MCP 规范要求 structuredContent 是对象，所以列表类工具被服务端包成 { data: [...] }。
  // 这里解包回数组，脚本其余的断言保持原样。
  if (data && typeof data === 'object' && !Array.isArray(data) && Array.isArray(data.data) && Object.keys(data).length === 1) data = data.data
  return { code: r.status, ok: r.ok, data, err: j && j.error, raw: t }
}

let pass = 0, fail = 0
const ck = (label, cond, detail) => { cond ? (pass++, console.log('  ✓ ' + label)) : (fail++, console.log('  ✗ ' + label + '  ' + (detail || ''))) }

console.log('【A】project.create：client_id 放顶层或 fields 都能生效')
{
  // 先建个客户备用
  const c = await call('client.create', { fields: { name: '__doc校验客户__', level: 'C', status: '潜在', owner_id: 'u1' } })
  created.clients.push(c.data.id)
  const p1 = await call('project.create', { fields: { name: '__doc校验项目_顶层__' }, client_id: c.data.id })
  ck('顶层 client_id 生效', p1.code === 200 && p1.data && p1.data.client_id === c.data.id, JSON.stringify(p1.data && p1.data.client_id))
  if (p1.data) created.projects.push(p1.data.id)

  const p2 = await call('project.create', { fields: { name: '__doc校验项目_内嵌__', client_id: c.data.id } })
  ck('fields 里的 client_id 也生效（它是白名单列）', p2.code === 200 && p2.data.client_id === c.data.id, 'client_id=' + JSON.stringify(p2.data && p2.data.client_id))
  if (p2.data) created.projects.push(p2.data.id)
}

console.log('\n【B】fields 白名单外的列被静默丢弃')
{
  const r = await call('client.create', { fields: { name: '__doc校验_白名单__', level: 'C', status: '潜在', 不存在的列: 'x', created_at: '1999-01-01' } })
  ck('未知列被丢弃且不报错', r.code === 200 && r.data && r.data.name === '__doc校验_白名单__' && !('不存在的列' in r.data), r.code)
  if (r.data) created.clients.push(r.data.id)
}

console.log('\n【C】task.toggle 不传 done 时取反')
{
  const t = await call('task.create', { fields: { title: '__doc校验任务__', owner_id: 'u7', prio: 'P2', lane: 'todo' } })
  created.tasks.push(t.data.id)
  ck('新建任务 done=false', t.data.done === false, String(t.data.done))
  const g1 = await call('task.toggle', { id: t.data.id })
  ck('不传 done → 变 true', g1.code === 200 && g1.data.done === true, String(g1.data && g1.data.done))
  const g2 = await call('task.toggle', { id: t.data.id, done: false })
  ck('显式 done=false → 变 false（不是取反）', g2.code === 200 && g2.data.done === false, String(g2.data && g2.data.done))
}

console.log('\n【D】task.move lane=null 移出看板')
{
  const id = created.tasks[0]
  const r1 = await call('task.move', { id, lane: null })
  ck('lane=null 后 lane 为空', r1.code === 200 && !r1.data.lane, JSON.stringify(r1.data && r1.data.lane))
  const r2 = await call('task.move', { id, lane: 'doing' })
  ck('lane=doing 正常入泳道', r2.code === 200 && r2.data.lane === 'doing', String(r2.data && r2.data.lane))
}

console.log('\n【E】普通成员 Token 的越权拦截')
{
  for (const [tool, args, want] of [
    ['task.delete', { id: created.tasks[0] }, 403],
    ['client.delete', { id: created.clients[0] }, 403],
    ['mcp.audit.list', {}, 403],
    ['mcp.rollback', { audit_id: '1' }, 403],
    ['project.create', { fields: { name: 'x' }, client_id: 'c1' }, 403],
    ['task.list', {}, 200],
    ['client.list', {}, 200],
  ]) {
    const r = await call(tool, args, M)
    ck(`member ${tool} → ${want}`, r.code === want, '实际 ' + r.code + ' ' + (r.err || ''))
  }
}

console.log('\n【F】错误码文案')
{
  const a = await call('client.get', { id: 'nonexistent_xyz' })
  ck('取不存在的记录 → 404 记录不存在', a.code === 404 && a.err === '记录不存在', a.code + ' ' + a.err)
  const b = await call('data.import', { table: 'wb_users', format: 'json', items: [{ name: 'x' }] })
  ck('data.import 非法表 → 400', b.code === 400 && /不支持的表/.test(b.err), b.code + ' ' + b.err)
  const c = await call('no.such.tool', {})
  ck('未知工具 → 400', c.code === 400 && /未知工具/.test(c.err), c.code + ' ' + c.err)
  const d = await call('client.update', { id: created.clients[0], fields: { 无此列: 1 } })
  ck('update 无合法列 → 400 no valid fields', d.code === 400 && /no valid fields/.test(d.err), d.code + ' ' + d.err)
}

console.log('\n【G】data.import 整批只写一条审计，可整批回滚')
{
  const imp = await call('data.import', {
    table: 'wb_clients', format: 'csv',
    csv: 'name,level,status\n__doc校验_导入A__,C,潜在\n__doc校验_导入B__,C,潜在',
  })
  ck('导入 2 行', imp.code === 200 && imp.data.count === 2, JSON.stringify(imp.data && imp.data.count))
  const aud = await call('mcp.audit.list', { tool: 'data.import' })
  const row = aud.data && aud.data[0]
  ck('审计仅一条、method=import', !!row && row.method === 'import', row && row.method)
  ck('after_data 是 JSON 字符串（需 parse）', !!(row && typeof row.after_data === 'string' && Array.isArray(JSON.parse(row.after_data))), row && typeof row.after_data)
  ck('新增操作 before_data 为字符串 "null" 或 null', !!(row && (row.before_data === 'null' || row.before_data === null)), JSON.stringify(row && row.before_data))
  if (row) {
    const rb = await call('mcp.rollback', { audit_id: String(row.id) })
    ck('整批回滚成功', rb.code === 200 && rb.data && String(rb.data.rolled_back) === String(row.id), rb.code + ' ' + JSON.stringify(rb.data || rb.err))
    // 回滚记录的 tool 是 mcp.rollback，必须不带 tool 过滤才查得到
    const aud2 = await call('mcp.audit.list', {})
    ck('原审计标记为 rolled_back', aud2.data.some(x => String(x.id) === String(row.id) && x.status === 'rolled_back'), '')
    ck('新增 rollback_of 记录（tool=mcp.rollback）', aud2.data.some(x => x.tool === 'mcp.rollback' && String(x.rollback_of) === String(row.id)), '')
    const filtered = await call('mcp.audit.list', { tool: 'data.import' })
    ck('按 tool=data.import 过滤查不到回滚记录（文档已注明）', !filtered.data.some(x => x.tool === 'mcp.rollback'), '')
  }
}

console.log('\n【H】清理校验数据')
{
  // 删任务、项目、客户
  const p = await call('project.batch_create', { items: [] })
  void p
  for (const id of created.tasks) await call('task.delete', { id })
  for (const id of created.projects) await call('project.delete', { id })
  for (const id of created.clients) await call('client.delete', { id })
  const rest = await call('client.list', {})
  const left = (rest.data || []).filter(x => /__doc校验/.test(x.name || ''))
  ck('校验数据已清理干净', left.length === 0, '残留 ' + left.length + ' 条')
}

await cleanup()
console.log('\n断言校验：通过 ' + pass + ' 项，失败 ' + fail + ' 项')
process.exit(fail ? 1 : 0)
