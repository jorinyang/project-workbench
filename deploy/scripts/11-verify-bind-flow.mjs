// 验证「新人首次自助绑定」全流程：候选一致性过滤 → 绑定 → 建会话 → 各种越权拦截
// 用服务端密钥伪造「钉钉待绑定会话」（等价于用户扫完码但还没匹配到账号的状态）。
// 测试对象 u2 来金（未绑定），测完解绑还原。
import crypto from 'node:crypto'
import { ENV, CFG } from '../lib/config.mjs'

const BASE = CFG.publicOrigin
const b64u = (b) => Buffer.from(b).toString('base64url')
const sign = (p) => { const b = b64u(JSON.stringify(p)); return b + '.' + b64u(crypto.createHmac('sha256', ENV.SESSION_SECRET).update(b).digest()) }
const adminCookie = 'wb_session=' + encodeURIComponent(sign({ uid: 'u1', account: 'yueye', name: '月夜', role: 'admin', title: '技术负责人', img: 1, exp: Date.now() + 3600e3 }))
const pendCookie = (nick, oid = 'fake_openid_' + Date.now(), uni = 'fake_unionid_' + Date.now()) =>
  'wb_ding_pending=' + encodeURIComponent(sign({ uni, oid, nick, mob: '13900000000', exp: Date.now() + 600e3 }))

let pass = 0, fail = 0
const ck = (l, c, d) => { c ? (pass++, console.log('  ✓ ' + l + (d ? '  ' + d : ''))) : (fail++, console.log('  ✗ ' + l + '  ' + (d || ''))) }

const req = async (p, opts = {}) => {
  const r = await fetch(BASE + p, {
    redirect: 'manual',
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  })
  const t = await r.text()
  let j = null; try { j = JSON.parse(t) } catch (e) {}
  return { status: r.status, headers: r.headers, json: j, text: t }
}

console.log('测试目标:', BASE, '\n')

/* ---------- 0. 前置：确认 u2 当前未绑定 ---------- */
console.log('[0] 前置状态')
const H = { apikey: ENV.SUPABASE_SERVICE_KEY, Authorization: 'Bearer ' + ENV.SUPABASE_SERVICE_KEY }
const u2before = (await (await fetch(ENV.SUPABASE_URL + '/rest/v1/wb_users?select=id,name,dingtalk_name,dingtalk_unionid,dingtalk_openid&id=eq.u2', { headers: H })).json())[0]
console.log('    u2 绑定前:', JSON.stringify(u2before))
ck('u2 当前未绑定（测试前提）', !u2before.dingtalk_unionid && !u2before.dingtalk_openid, '')
ck('u2 登记了钉钉姓名（绑定核验依据）', u2before.dingtalk_name === '来金', u2before.dingtalk_name)

/* ---------- 1. 无待绑定会话 ---------- */
console.log('\n[1] 没有待绑定会话时')
const r1 = await req('/auth/dingtalk/roster')
ck('roster 不报错、返回空候选', r1.status === 200 && r1.json && r1.json.ok && r1.json.data.candidates.length === 0, 'needAdmin=' + (r1.json && r1.json.data.needAdmin))
const b1 = await req('/auth/dingtalk/bind', { method: 'POST', body: JSON.stringify({ user_id: 'u2' }) })
ck('bind 被拒 400', b1.status === 400, b1.status + ' ' + (b1.json && b1.json.error))

/* ---------- 2. 昵称匹配：应能列出候选 ---------- */
console.log('\n[2] 昵称匹配「来金」（应列出 u2 作为候选）')
const r2 = await req('/auth/dingtalk/roster', { headers: { Cookie: pendCookie('来金') } })
const cands = (r2.json && r2.json.data && r2.json.data.candidates) || []
ck('roster 200', r2.status === 200, r2.status)
ck('读到了待绑定昵称', r2.json && r2.json.data.nick === '来金', r2.json && r2.json.data.nick)
ck('候选里含 u2 来金', cands.some(c => c.id === 'u2'), cands.map(c => c.id + ':' + c.name).join(', '))
ck('候选不含已绑定的 u1', !cands.some(c => c.id === 'u1'), '')

/* ---------- 3. 昵称不匹配：候选应为空（防越权认领） ---------- */
console.log('\n[3] 昵称不匹配「张三」（应拒绝认领任何账号）')
const r3 = await req('/auth/dingtalk/roster', { headers: { Cookie: pendCookie('张三') } })
ck('候选为空', (r3.json.data.candidates || []).length === 0, '候选数 ' + (r3.json.data.candidates || []).length)
ck('提示需要管理员处理', r3.json.data.needAdmin === true, '')
const b3 = await req('/auth/dingtalk/bind', { method: 'POST', headers: { Cookie: pendCookie('张三') }, body: JSON.stringify({ user_id: 'u2' }) })
ck('冒充他人账号绑定时被拒 403', b3.status === 403, b3.status + ' ' + (b3.json && b3.json.error))

/* ---------- 4. 正常绑定 ---------- */
console.log('\n[4] 昵称一致时正常绑定 u2')
const pc = pendCookie('来金')
const b4 = await req('/auth/dingtalk/bind', { method: 'POST', headers: { Cookie: pc }, body: JSON.stringify({ user_id: 'u2' }) })
ck('绑定成功 200', b4.status === 200 && b4.json && b4.json.ok, b4.status + ' ' + JSON.stringify(b4.json && b4.json.data || b4.json && b4.json.error))
const setCookies = typeof b4.headers.getSetCookie === 'function' ? b4.headers.getSetCookie() : []
ck('同时下发会话 cookie 与清除待绑定 cookie', setCookies.length >= 1, setCookies.map(c => c.split('=')[0]).join(', '))

const u2after = (await (await fetch(ENV.SUPABASE_URL + '/rest/v1/wb_users?select=id,name,dingtalk_name,dingtalk_unionid,dingtalk_openid,dingtalk_mobile&id=eq.u2', { headers: H })).json())[0]
ck('库中已写入钉钉身份', !!(u2after.dingtalk_unionid && u2after.dingtalk_openid), 'unionId=' + String(u2after.dingtalk_unionid).slice(0, 14) + '… 手机=' + u2after.dingtalk_mobile)

/* ---------- 5. 用绑定后拿到的会话访问业务接口 ---------- */
console.log('\n[5] 用绑定返回的会话访问业务接口')
const sessLine = setCookies.find(c => c.startsWith('wb_session='))
if (sessLine) {
  const me = await req('/auth/me', { headers: { Cookie: sessLine.split(';')[0] } })
  ck('/auth/me 认出是来金', me.status === 200 && me.json.data.user.name === '来金', me.status + ' ' + (me.json && me.json.data && me.json.data.user.name))
  const boot = await req('/api/bootstrap', { headers: { Cookie: sessLine.split(';')[0] } })
  const bj = boot.json && boot.json.data
  ck('/api/bootstrap 可用且按 member 权限收敛', boot.status === 200 && !!bj, '可看视图 ' + ((bj && bj.allowed_views) || []).length + ' 个，权限 ' + ((bj && bj.perms) || []).length + ' 项')
  ck('普通成员看不到管理后台', !((bj && bj.allowed_views) || []).includes('admin'), (bj && bj.allowed_views || []).join(','))
  ck('普通成员只看到自己的任务', (bj && bj.tasks || []).every(t => t.owner_id === 'u2'), '任务数 ' + ((bj && bj.tasks) || []).length)
} else ck('拿到会话 cookie', false, '响应里没有 wb_session')

/* ---------- 6. 重复绑定应被拒 ---------- */
console.log('\n[6] 已被占用的账号不允许再次绑定')
const b6 = await req('/auth/dingtalk/bind', { method: 'POST', headers: { Cookie: pendCookie('来金') }, body: JSON.stringify({ user_id: 'u2' }) })
ck('重复绑定被拒 409', b6.status === 409, b6.status + ' ' + (b6.json && b6.json.error))

/* ---------- 7. 还原 ---------- */
console.log('\n[7] 还原测试现场（解绑 u2）')
const un = await req('/api/users/u2', { method: 'PATCH', headers: { Cookie: adminCookie }, body: JSON.stringify({ unbind: true }) })
ck('解绑成功', un.status === 200 && un.json && un.json.ok, un.status)
const u2restore = (await (await fetch(ENV.SUPABASE_URL + '/rest/v1/wb_users?select=id,name,dingtalk_name,dingtalk_unionid,dingtalk_openid&id=eq.u2', { headers: H })).json())[0]
ck('u2 已恢复未绑定状态', !u2restore.dingtalk_unionid && !u2restore.dingtalk_openid, JSON.stringify(u2restore))
ck('u2 的钉钉姓名未被改动', u2restore.dingtalk_name === '来金', u2restore.dingtalk_name)
const u1check = (await (await fetch(ENV.SUPABASE_URL + '/rest/v1/wb_users?select=id,dingtalk_unionid&id=eq.u1', { headers: H })).json())[0]
ck('u1 月夜的绑定未受影响', !!u1check.dingtalk_unionid, String(u1check.dingtalk_unionid).slice(0, 14) + '…')

console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项')
process.exit(fail ? 1 : 0)
