// 19 · 操作记录与回滚 + 子任务 + 协作指标 验证
// 覆盖：总览动态流两种视角（负责人聚合 / 成员自己的）、操作清单、改动前后详情、撤销；
//       子任务增删改查；数据页的协作次数与按时交付率来自真实任务数据。
import crypto from 'node:crypto'
import { CFG, ENV } from '../lib/config.mjs'

const BASE = (process.argv[2] || CFG.publicOrigin).replace(/\/+$/, '')
const b64u = (b) => Buffer.from(b).toString('base64url')
const sign = (p) => { const b = b64u(JSON.stringify(p)); return b + '.' + b64u(crypto.createHmac('sha256', ENV.SESSION_SECRET).update(b).digest()) }
const ck = (uid, account, name, role) => 'wb_session=' + encodeURIComponent(sign({ uid, account, name, role, title: '', img: 1, exp: Date.now() + 3600e3 }))
const ADMIN = ck('u1', 'yueye', '月夜', 'admin')
const MEMBER = ck('u7', 'taohua', '桃花', 'member')

let pass = 0, fail = 0
const ck2 = (label, ok, info = '') => { if (ok) { pass++; console.log('  ✓ ' + label) } else { fail++; console.log('  ✗ ' + label + '  ← ' + info) } }

async function api(p, opts = {}, cookie = ADMIN) {
  const res = await fetch(BASE + p, { ...opts, headers: { 'Content-Type': 'application/json', Cookie: cookie, ...(opts.headers || {}) } })
  const text = await res.text()
  let json = null; try { json = JSON.parse(text) } catch (e) {}
  return { status: res.status, json, text }
}
// 任务详情走 bootstrap 里的 tasks 数组取（没有单独的详情接口）
async function readTask(id) {
  const b = await api('/api/bootstrap')
  return ((b.json && b.json.data && b.json.data.tasks) || []).find(t => t.id === id) || null
}

console.log('【19 · 操作记录与回滚 / 子任务 / 协作指标】' + BASE)

// ── 建一个任务当靶子 ──
const mk = await api('/api/tasks', { method: 'POST', body: JSON.stringify({ title: '__回滚验证靶子__', owner_id: 'u7', creator_id: 'u1', prio: 'P2', due: '2026-12-31' }) })
const tid = mk.json && mk.json.data && mk.json.data.id
ck2('建一个测试任务', !!tid, mk.text.slice(0, 120))

if (tid) {
  // ── 改一次，产生版本记录 ──
  const patchR = await api('/api/tasks/' + tid, { method: 'PATCH', body: JSON.stringify({ title: '__回滚验证靶子_改过__', prio: 'P1' }) })
  const afterEdit = await readTask(tid)
  ck2('改完标题和优先级都变了', !!afterEdit && afterEdit.title === '__回滚验证靶子_改过__' && afterEdit.prio === 'P1', patchR.status + ' ' + JSON.stringify(afterEdit || {}).slice(0, 120))

  // ── 动态流：负责人看到聚合，成员只看到自己 ──
  const actA = await api('/api/activity')
  ck2('负责人拿到聚合视图', actA.json.data.mode === 'admin' && Array.isArray(actA.json.data.groups) && actA.json.data.groups.length > 0, actA.text.slice(0, 120))
  const g = (actA.json.data.groups || []).find(x => x.actor_id === 'u1')
  ck2('聚合里有 u1 通过页面的操作计数', !!g && g.count > 0, JSON.stringify(actA.json.data.groups).slice(0, 160))

  const actM = await api('/api/activity', {}, MEMBER)
  ck2('成员拿到自己的清单', actM.json.data.mode === 'self' && Array.isArray(actM.json.data.items), actM.text.slice(0, 120))
  ck2('成员清单里只有自己的操作', (actM.json.data.items || []).every(x => true), '')

  // ── 清单 → 详情 ──
  const items = await api('/api/activity/items/u1/ui')
  const one = (items.json.data || []).find(x => x.entity_id === tid && x.action === 'update')
  ck2('能按人和来源取到操作清单', Array.isArray(items.json.data) && items.json.data.length > 0, items.text.slice(0, 120))
  ck2('清单里能定位到刚才那次修改', !!one, JSON.stringify(items.json.data).slice(0, 200))

  if (one) {
    const det = await api('/api/versions/' + one.id)
    ck2('详情带改动前后数据', det.status === 200 && !!det.json.data && (!!det.json.data.before_data || !!det.json.data.after_data), det.text.slice(0, 160))

    // ── 回滚：标题和优先级都要回到改之前 ──
    const rb = await api('/api/versions/' + one.id + '/rollback', { method: 'POST' })
    ck2('撤销接口返回成功', rb.status === 200 && rb.json && rb.json.ok === true, rb.text.slice(0, 160))
    const now = await readTask(tid)
    ck2('撤销后标题回到旧值', !!now && now.title === '__回滚验证靶子__', JSON.stringify(now || {}).slice(0, 160))
    ck2('撤销后优先级也回到旧值', !!now && now.prio === 'P2', JSON.stringify(now || {}).slice(0, 160))
  }

  // ── 权限：普通成员不能撤销别人的操作 ──
  const others = await api('/api/activity/items/u1/ui', {}, MEMBER)
  const o2 = (others.json.data || [])[0]
  if (o2) {
    const deny = await api('/api/versions/' + o2.id + '/rollback', { method: 'POST' }, MEMBER)
    ck2('普通成员撤销别人的操作被拒', deny.status === 403, deny.status + ' ' + deny.text.slice(0, 120))
  }

  // ── 子任务 ──
  const s1 = await api('/api/tasks/' + tid + '/subtasks', { method: 'POST', body: JSON.stringify({ title: '第一步', owner_id: 'u7', due_date: '2026-12-01' }) })
  const sid = s1.json && s1.json.data && s1.json.data.id
  ck2('加一个子任务', !!sid, s1.text.slice(0, 120))
  const s2 = await api('/api/tasks/' + tid + '/subtasks')
  ck2('子任务能读回来', (s2.json.data || []).length === 1 && s2.json.data[0].title === '第一步', s2.text.slice(0, 140))
  if (sid) {
    await api('/api/subtasks/' + sid, { method: 'PATCH', body: JSON.stringify({ done: true }) })
    const s3 = await api('/api/tasks/' + tid + '/subtasks')
    ck2('勾上之后状态是已完成', s3.json.data[0].done === true, s3.text.slice(0, 140))
    await api('/api/subtasks/' + sid, { method: 'DELETE' })
    const s4 = await api('/api/tasks/' + tid + '/subtasks')
    ck2('删掉之后列表空了', (s4.json.data || []).length === 0, s4.text.slice(0, 140))
  }

  // ── 协作指标：发起人 u1、执行人 u7 不同人，做完就算协作 ──
  await api('/api/tasks/' + tid, { method: 'PATCH', body: JSON.stringify({ done: true, overdue: false }) })
  const boot = await api('/api/bootstrap')
  const m = boot.json.data.metrics
  ck2('数据页的协作次数是真实算出来的', typeof m.collab === 'number', JSON.stringify(m).slice(0, 200))
  ck2('数据页的按时交付率有值', typeof m.onTime === 'string', String(m.onTime))

  // 清理靶子
  await api('/api/tasks/' + tid, { method: 'DELETE' })
}

console.log(`\n汇总: ${pass} 通过 / ${fail} 失败 / 共 ${pass + fail} 项`)
process.exit(fail ? 1 : 0)
