// 16 · 钉钉头像验证：① 绑定回调写入 avatar_url ② 前端优先渲染钉钉头像 + 挂掉时逐级回退
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ENV, CFG } from '../lib/config.mjs'

const B = CFG.publicOrigin
const b64u = (b) => Buffer.from(b).toString('base64url')
const sign = (p) => { const b = b64u(JSON.stringify(p)); return b + '.' + b64u(crypto.createHmac('sha256', ENV.SESSION_SECRET).update(b).digest()) }
const sess = (u) => 'wb_session=' + encodeURIComponent(sign({ uid: u.id, account: u.account, name: u.name, role: u.role, title: u.title || '', img: 1, exp: Date.now() + 3600e3 }))
const ADMIN = sess({ id: 'u1', account: 'yueye', name: '月夜', role: 'admin', title: '技术负责人' })
const SB = { apikey: ENV.SUPABASE_SERVICE_KEY, Authorization: 'Bearer ' + ENV.SUPABASE_SERVICE_KEY, 'Content-Type': 'application/json' }
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
let pass = 0, fail = 0
const ck = (l, c, d) => { c ? (pass++, console.log('  ✓ ' + l + (d ? '  ' + d : ''))) : (fail++, console.log('  ✗ ' + l + '  ' + (d || ''))) }
const setAvatar = async (id, v) => {
  for (let i = 0; i < 5; i++) {
    try {
      const r = await fetch(ENV.SUPABASE_URL + '/rest/v1/wb_users?id=eq.' + id, { method: 'PATCH', headers: SB, body: JSON.stringify({ avatar_url: v }) })
      if (r.status < 300) return true
    } catch (e) { /* 网络抖动，重试 */ }
    await sleep(1000 * (i + 1))
  }
  return false
}

// Supabase 直连偶发 ECONNRESET，读写都带重试
const sbGet = async (q) => {
  for (let i = 0; i < 6; i++) {
    try { return await (await fetch(ENV.SUPABASE_URL + '/rest/v1/' + q, { headers: SB })).json() } catch (e) { await sleep(800 * (i + 1)) }
  }
  throw new Error('Supabase 读取连续失败: ' + q)
}
const u2row = () => sbGet('wb_users?select=avatar_url,dingtalk_unionid&id=eq.u2').then(r => r[0] || {})

// 用一个**真实可加载**的图片当「钉钉头像」（与来金自己的占位图 img=47 不同，便于区分）
const FAKE_AV = 'https://i.pravatar.cc/80?img=33'

// u2 是绑定链路的常驻试验账号，但它的 avatar_url 可能是**线上真实值**——
// 来金只要扫码登录过一次就会带上真实钉钉头像。所以先存下来，跑完原样还原；
// 用「一律清空」会把真实头像一起抹掉（2026-09-28 实测踩到）。
const savedAv = (await u2row()).avatar_url || null

/* ---------- 0. 前置：确保 u2 处于未绑定、无头像状态 ---------- */
console.log('[0] 前置清理')
{
  await fetch(B + '/api/users/u2', { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ADMIN }, body: JSON.stringify({ unbind: true, avatar_url: null }) })
  await setAvatar('u2', null)
  const pre = await u2row()
  ck('u2 已复位（未绑定 + 无头像）', !pre.dingtalk_unionid && !pre.avatar_url, JSON.stringify(pre))
}

/* ---------- 1. 绑定回调是否写入头像 ---------- */
console.log('\n[1] 首次绑定链路：钉钉带回的头像是否落库')
{
  const pend = 'wb_ding_pending=' + encodeURIComponent(sign({ uni: 'u_av_' + Date.now(), oid: 'o_av_' + Date.now(), nick: '来金', mob: '13900000000', av: FAKE_AV, exp: Date.now() + 600e3 }))
  const r = await fetch(B + '/auth/dingtalk/bind', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: pend }, body: JSON.stringify({ user_id: 'u2' }) })
  const j = await r.json().catch(() => null)
  ck('绑定成功', r.status === 200 && j && j.ok, r.status)
  const row = await u2row()
  ck('绑定时写入了 avatar_url', row.avatar_url === FAKE_AV, JSON.stringify(row.avatar_url))
  // 还原（解绑 + 头像回到跑之前的值）
  await fetch(B + '/api/users/u2', { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ADMIN }, body: JSON.stringify({ unbind: true }) })
  await setAvatar('u2', savedAv)
  const back = await u2row()
  ck('测试现场已还原（解绑 + 头像回到跑之前的值）', !back.dingtalk_unionid && (back.avatar_url || null) === savedAv, JSON.stringify(back))
}

/* ---------- 2. bootstrap 是否把头像发给前端 ---------- */
console.log('\n[2] bootstrap 是否带出头像')
{
  await setAvatar('u2', FAKE_AV)
  const boot = (await (await fetch(B + '/api/bootstrap', { headers: { Cookie: ADMIN } })).json()).data
  const u2 = boot.members.find(m => m.id === 'u2')
  ck('members 里带 avatar_url', u2 && u2.avatar_url === FAKE_AV, u2 && u2.avatar_url)
  ck('同时保留了回退用的 img 编号', typeof u2.img === 'number', String(u2.img))
}

/* ---------- 3. 浏览器实测渲染与回退 ---------- */
console.log('\n[3] 浏览器实测：优先用钉钉头像，挂了逐级回退')
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const PORT = 9338
const profile = path.join(os.tmpdir(), 'wb-cdp6-' + Date.now())
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--mute-audio', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: 'ignore', windowsHide: true })
let wsUrl = null
for (let i = 0; i < 40; i++) {
  try { const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); const p = l.find(t => t.type === 'page'); if (p && p.webSocketDebuggerUrl) { wsUrl = p.webSocketDebuggerUrl; break } } catch (e) {}
  await sleep(500)
}
try {
  if (!wsUrl) throw new Error('Chrome 没起来')
  const ws = new WebSocket(wsUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  let id = 0; const pending = new Map()
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } }
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, m => m.error ? rej(new Error(method + ': ' + JSON.stringify(m.error))) : res(m.result)); ws.send(JSON.stringify({ id: i, method, params })) })
  const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text); return r.result && r.result.value }

  await send('Network.enable'); await send('Page.enable')
  await send('Network.setCacheDisabled', { cacheDisabled: true })
  await send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1100, deviceScaleFactor: 1, mobile: false })
  const cookieVal = sign({ uid: 'u1', account: 'yueye', name: '月夜', role: 'admin', title: '技术负责人', img: 1, exp: Date.now() + 3600e3 })
  await send('Network.setCookie', { name: 'wb_session', value: cookieVal, domain: new URL(B).hostname, path: '/', httpOnly: true, sameSite: 'Lax' })
  await send('Page.navigate', { url: B + '/' }); await sleep(4500)
  await ev(`WB.go('members')`); await sleep(1500)

  const probe = await ev(`(() => {
    const im = Array.from(document.querySelectorAll('img.av'));
    return JSON.stringify({
      total: im.length,
      ding: im.filter(x => x.dataset.ding === '1').length,
      sampleDing: (im.find(x => x.dataset.ding === '1') || {}).src || '',
      hasDingUrl: im.some(x => x.src === ${JSON.stringify(FAKE_AV)})
    });
  })()`)
  const p = JSON.parse(probe || '{}')
  console.log('    头像探针:', probe)
  ck('页面上渲染出了头像', p.total > 0, p.total + ' 个')
  ck('有头像标记为「来自钉钉」', p.ding >= 1, p.ding + ' 个')
  ck('钉钉头像的 URL 被真的用上了（未被替换成占位图）', p.hasDingUrl, p.sampleDing)
  ck('不用钉钉头像的人仍然走占位图', p.total - p.ding >= 1, (p.total - p.ding) + ' 个')

  // 换成一个必然加载失败的地址，验证第一层回退到占位头像
  // 用整页重载拿新数据，比调页面内部函数稳（refresh 不在全局作用域里）
  await setAvatar('u2', B + '/no-such-avatar-404.png')
  await send('Page.navigate', { url: B + '/' }); await sleep(5000)
  await ev(`WB.go('members')`); await sleep(4500)
  const fb = await ev(`(() => {
    const im = Array.from(document.querySelectorAll('img.av')).find(x => x.dataset.name === '来金');
    return JSON.stringify({ src: im ? im.src : '', isFallback: im ? im.dataset.fallback === '1' : false, tag: im ? im.tagName : 'replaced' });
  })()`)
  console.log('    回退结果:', fb)
  const f = JSON.parse(fb || '{}')
  ck('钉钉头像挂掉时回退到占位头像（pravatar）', f.isFallback && /pravatar/.test(f.src), f.src || f.tag)

  await setAvatar('u2', savedAv)
  console.log('    （测试头像已还原为跑之前的值）')
  try { ws.close() } catch (e) {}
} catch (e) {
  console.error('✗ 浏览器测试出错:', e.message); fail++
} finally {
  await setAvatar('u2', savedAv)
  try { chrome.kill() } catch (e) {}
  await sleep(1000)
  try { fs.rmSync(profile, { recursive: true, force: true }) } catch (e) {}
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项')
  process.exit(fail ? 1 : 0)
}
