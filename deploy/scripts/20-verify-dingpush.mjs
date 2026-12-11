// 20 · 钉钉机器人推送验证
// 覆盖：拿 access_token（只读，不发消息）、拼消息内容、真发一条到发起人自己的钉钉、
//       提醒开关确实管住推送（关着就不发）。
import crypto from 'node:crypto'
import { CFG, ENV } from '../lib/config.mjs'

const BASE = (process.argv[2] || CFG.publicOrigin).replace(/\/+$/, '')
const b64u = (b) => Buffer.from(b).toString('base64url')
const sign = (p) => { const b = b64u(JSON.stringify(p)); return b + '.' + b64u(crypto.createHmac('sha256', ENV.SESSION_SECRET).update(b).digest()) }
const ADMIN = 'wb_session=' + encodeURIComponent(sign({ uid: 'u1', account: 'yueye', name: '月夜', role: 'admin', title: '技术负责人', img: 1, exp: Date.now() + 3600e3 }))

let pass = 0, fail = 0
const ck = (label, ok, info = '') => { if (ok) { pass++; console.log('  ✓ ' + label) } else { fail++; console.log('  ✗ ' + label + '  ← ' + info) } }

async function api(p, opts = {}) {
  const res = await fetch(BASE + p, { ...opts, headers: { 'Content-Type': 'application/json', Cookie: ADMIN, ...(opts.headers || {}) } })
  const text = await res.text()
  let json = null; try { json = JSON.parse(text) } catch (e) {}
  return { status: res.status, json, text }
}

console.log('【20 · 钉钉机器人推送】' + BASE)

// 1. 拿钉钉 access_token —— 只读，不发消息，验证 appKey/appSecret 有效
const tokRes = await fetch('https://api.dingtalk.com/v1.0/oauth2/accessToken', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ appKey: ENV.DINGTALK_CLIENT_ID, appSecret: ENV.DINGTALK_CLIENT_SECRET }),
})
const tok = await tokRes.json()
ck('钉钉 access_token 拿得到', !!(tok && tok.accessToken), JSON.stringify(tok).slice(0, 140))
ck('token 有效期正常', !!(tok && tok.expireIn > 0), JSON.stringify(tok).slice(0, 140))

// 2. 开关存在账号上
const off = await api('/api/me/notif-prefs', { method: 'POST', body: JSON.stringify({ notif_assign: false, notif_overdue: false, notif_standup: false }) })
ck('提醒开关能存到账号上', off.status === 200 && off.json && off.json.ok === true, off.text.slice(0, 140))
const on = await api('/api/me/notif-prefs', { method: 'POST', body: JSON.stringify({ notif_standup: true }) })
ck('打开站会摘要开关', on.status === 200 && on.json.data.notif_standup === true, on.text.slice(0, 140))

// 3. 先看一眼要发什么（dry_run，不真发）
const dry = await api('/api/me/standup', { method: 'POST', body: JSON.stringify({ dry_run: true }) })
const payload = dry.json && dry.json.data && dry.json.data.payload
ck('能拼出待发消息', !!payload && !!payload.msgParam, dry.text.slice(0, 220))
ck('接收人是绑定的钉钉账号', !!(payload && payload.userIds && payload.userIds.length), JSON.stringify(payload && payload.userIds).slice(0, 120))
ck('消息正文里有站会摘要', !!(payload && payload.msgParam && payload.msgParam.indexOf('站会摘要') >= 0), String(payload && payload.msgParam).slice(0, 160))
ck('dry_run 不会真的发出去', dry.json.data.dryRun === true, dry.text.slice(0, 120))

// 4. 真发一条到发起人自己（月夜），验证机器人确实能投递
const real = await api('/api/me/standup', { method: 'POST', body: JSON.stringify({ dry_run: false }) })
const rd = real.json && real.json.data
ck('真发返回成功', real.status === 200 && !!rd && !rd.error && !rd.skipped, real.text.slice(0, 240))

// 5. 开关关上就不再推
await api('/api/me/notif-prefs', { method: 'POST', body: JSON.stringify({ notif_standup: false }) })
const again = await api('/api/me/standup', { method: 'POST', body: JSON.stringify({ dry_run: false }) })
ck('开关关着就不推了', again.json.data && again.json.data.skipped === '开关没打开', again.text.slice(0, 200))

console.log(`\n汇总: ${pass} 通过 / ${fail} 失败 / 共 ${pass + fail} 项`)
process.exit(fail ? 1 : 0)
