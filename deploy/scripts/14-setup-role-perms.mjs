// 14 · 初始化：按岗位配置每个人的原子权限（决定他能用哪些 MCP 工具），并清空现有 MCP 配置
//   node scripts/14-setup-role-perms.mjs --dry-run   只预览
//   node scripts/14-setup-role-perms.mjs             实际执行
import crypto from 'node:crypto'
import { ENV, CFG } from '../lib/config.mjs'

const DRY = process.argv.includes('--dry-run')
const B = CFG.publicOrigin
const b64u = (b) => Buffer.from(b).toString('base64url')
const sign = (p) => { const b = b64u(JSON.stringify(p)); return b + '.' + b64u(crypto.createHmac('sha256', ENV.SESSION_SECRET).update(b).digest()) }
const ADMIN_COOKIE = 'wb_session=' + encodeURIComponent(sign({ uid: 'u1', account: 'yueye', name: '月夜', role: 'admin', title: '技术负责人', img: 1, exp: Date.now() + 3600e3 }))
const SB = { apikey: ENV.SUPABASE_SERVICE_KEY, Authorization: 'Bearer ' + ENV.SUPABASE_SERVICE_KEY, 'Content-Type': 'application/json' }

/* ---------------- 权限矩阵：按岗位追加 ---------------- */
// 基线 = 原系统的「普通成员默认权限」，人人都有
const BASE = ['overview', 'clients', 'projects', 'calendar', 'tasks', 'members',
  'client.create', 'client.edit', 'settlement.create', 'settlement.edit',
  'task.create', 'task.edit', 'task.move', 'data.import']

// 在基线之上按岗位追加。**顺序匹配，第一条命中即用 —— 越具体的规则必须排在越前面**
// （"讲师"这种宽泛词只能放最后兜底，否则会把"业务合伙人/讲师"这类复合岗位先吃掉）
const MATRIX = [
  {
    match: /技术负责人|业务决策者|业务中台|负责人/,
    label: '管理员',
    all: true,
    why: '负责人，网页与 MCP 全部权限',
  },
  {
    match: /业务合伙人/,
    label: '业务合伙人',
    add: ['project.create', 'project.edit', 'event.create', 'event.delete'],
    why: '对外拿单：能新建项目、改项目、排课；不碰结算与删除',
  },
  {
    match: /行政|财务/,
    label: '行政/财务',
    add: ['settlement.delete', 'event.create', 'event.delete', 'data.export'],
    why: '管钱：结算可删（冲账）、可导台账；排课要能建删日程',
  },
  {
    match: /实施工程师/,
    label: '实施工程师',
    add: ['project.edit', 'event.create'],
    why: '实施：能改项目（进度/成员/客户归属）、能排日程；不碰结算与删除',
  },
  {
    match: /技术工程师|讲师/,
    label: '技术工程师/讲师',
    add: ['project.edit', 'event.create', 'event.delete'],
    why: '技术授课：能改项目、能排课；不碰结算与删除',
  },
]

/* ---------------- 工具 ---------------- */
const api = async (p, opts = {}) => {
  const r = await fetch(B + p, { ...opts, headers: { Cookie: ADMIN_COOKIE, 'Content-Type': 'application/json', ...(opts.headers || {}) } })
  const t = await r.text(); let j = null; try { j = JSON.parse(t) } catch (e) {}
  return { status: r.status, json: j, text: t }
}
const sb = async (p, opts = {}) => {
  const r = await fetch(ENV.SUPABASE_URL + '/rest/v1/' + p, { ...opts, headers: { ...SB, ...(opts.headers || {}) } })
  const t = await r.text(); let j = null; try { j = JSON.parse(t) } catch (e) {}
  return { status: r.status, json: j, text: t }
}
const avail = (need, role, perms) => role === 'admin' || !need || perms.includes(need)

/* ---------------- 1. 读现状 ---------------- */
const boot = (await api('/api/bootstrap')).json.data
const TOOLS = boot.mcp.tools
const allPerms = (await api('/api/perm-catalog')).json.data.catalog.flatMap(g => g.perms.map(p => p[0]))
const users = boot.members
const tokens = (await api('/api/mcp/tokens')).json.data

console.log('='.repeat(78))
console.log('现有 MCP Token（将被清空）：' + tokens.length + ' 把')
tokens.forEach(t => console.log('  ' + t.id + '  ' + String(t.name).padEnd(24) + String(t.role).padEnd(8) + (t.owner_name || '未绑定').padEnd(8) + (t.active ? '启用' : '停用')))
console.log('='.repeat(78))
console.log('\n按岗位配置后的权限与可用 MCP 工具：\n')

const plan = []
for (const u of users) {
  const rule = MATRIX.find(r => r.match.test(u.title || ''))
  if (!rule) { console.log('  ⚠ ' + u.name + '（' + u.title + '）没有匹配到岗位规则，跳过'); continue }
  const perms = rule.all ? allPerms.slice() : Array.from(new Set(BASE.concat(rule.add || []))).filter(p => allPerms.includes(p))
  const role = rule.all ? 'admin' : 'member'
  const okTools = TOOLS.filter(t => avail(t.need, role, perms)).length
  plan.push({ id: u.id, name: u.name, title: u.title, role, rule: rule.label, perms })
  console.log('  ' + u.id + '  ' + String(u.name).padEnd(5) + String(u.title).padEnd(16) + String(rule.label).padEnd(12) +
    '权限 ' + String(perms.length).padStart(2) + ' 项 · 可用 MCP 工具 ' + okTools + '/' + TOOLS.length)
  console.log('        追加理由：' + rule.why)
  if (!rule.all) {
    const extra = perms.filter(p => !BASE.includes(p))
    console.log('        基线 14 项之上追加：' + (extra.length ? extra.join(', ') : '（无）'))
  }
}

console.log('\n对比：成员将不再能用的工具（相对"人人都是基线"）')
for (const p of plan.filter(x => x.role === 'member')) {
  const oldOk = TOOLS.filter(t => avail(t.need, 'member', BASE))
  const newOk = TOOLS.filter(t => avail(t.need, p.role, p.perms))
  const gained = newOk.filter(t => !oldOk.includes(t)).map(t => t.name)
  console.log('  ' + String(p.name).padEnd(5) + '新增可用：' + (gained.length ? gained.join(', ') : '无'))
}

if (DRY) { console.log('\n（--dry-run 预览结束，未做任何改动）'); process.exit(0) }

/* ---------------- 2. 清空现有 MCP Token ---------------- */
console.log('\n' + '='.repeat(78))
console.log('清空现有 MCP Token …')
const del = await sb('wb_mcp_tokens?id=not.is.null', { method: 'DELETE' })
console.log(del.status < 300 ? '  ✓ 已清空 ' + tokens.length + ' 把' : '  ✗ 清空失败: ' + del.text.slice(0, 200))
const left = (await api('/api/mcp/tokens')).json.data
console.log('  复查剩余：' + left.length + ' 把')

/* ---------------- 3. 写入岗位权限 ---------------- */
console.log('\n' + '='.repeat(78))
console.log('写入岗位权限 …')
let okc = 0
for (const p of plan) {
  const r = await api('/api/users/' + p.id, { method: 'PATCH', body: JSON.stringify({ perms: p.perms }) })
  const good = r.status === 200 && r.json && r.json.ok
  if (good) okc++
  console.log('  ' + (good ? '✓' : '✗') + ' ' + String(p.name).padEnd(5) + String(p.rule).padEnd(12) + p.perms.length + ' 项' + (good ? '' : '  ' + r.text.slice(0, 120)))
}
console.log('\n完成：' + okc + '/' + plan.length + ' 个账号已配置，MCP Token 已清空')

/* ---------------- 4. 复查 ---------------- */
console.log('\n' + '='.repeat(78))
console.log('复查（重新拉 bootstrap 核对）')
const boot2 = (await api('/api/bootstrap')).json.data
for (const m of boot2.members) {
  const perms = m.perms || []
  const cnt = TOOLS.filter(t => avail(t.need, m.role, perms)).length
  console.log('  ' + m.id + '  ' + String(m.name).padEnd(5) + String(m.role).padEnd(8) + String(m.title || '').padEnd(16) + '权限 ' + String(perms.length).padStart(2) + ' · MCP 工具 ' + cnt + '/35')
}
console.log('\n下一步：各成员自行登录 → 左侧「MCP 接入」→ 生成我的 Token，即得到与其岗位权限一致的 Token。')
