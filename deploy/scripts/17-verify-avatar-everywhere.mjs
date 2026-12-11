// 17 · 头像全局统一验证：逐个视图检查「有钉钉头像的人」是否都渲染成了钉钉头像
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { ENV, CFG } from '../lib/config.mjs'

const B = CFG.publicOrigin
const b64u = (b) => Buffer.from(b).toString('base64url')
const sign = (p) => { const b = b64u(JSON.stringify(p)); return b + '.' + b64u(crypto.createHmac('sha256', ENV.SESSION_SECRET).update(b).digest()) }
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const SB = { apikey: ENV.SUPABASE_SERVICE_KEY, Authorization: 'Bearer ' + ENV.SUPABASE_SERVICE_KEY, 'Content-Type': 'application/json' }
let pass = 0, fail = 0
const ck = (l, c, d) => { c ? (pass++, console.log('  ✓ ' + l + (d ? '  ' + d : ''))) : (fail++, console.log('  ✗ ' + l + '  ' + (d || ''))) }

const setAvatar = async (id, v) => {
  for (let i = 0; i < 6; i++) {
    try { const r = await fetch(ENV.SUPABASE_URL + '/rest/v1/wb_users?id=eq.' + id, { method: 'PATCH', headers: SB, body: JSON.stringify({ avatar_url: v }) }); if (r.status < 300) return true } catch (e) {}
    await sleep(800 * (i + 1));
  }
  return false;
};
const getAvatar = async (id) => {
  try { const j = await (await fetch(ENV.SUPABASE_URL + '/rest/v1/wb_users?select=avatar_url&id=eq.' + id, { headers: SB })).json(); return (j[0] && j[0].avatar_url) || null } catch (e) { return null }
};
// 进入前的真实头像值 —— 跑完必须原样还回去。
// 这里踩过一次坑：早先的清理是「一律置 null」，结果是连线上真实的钉钉头像一起抹掉，
// 而 u1/u2 是真人账号（月夜 / 来金），只要他们扫码登录过一次就会带着真实头像。
const savedAv = { u1: await getAvatar('u1'), u2: await getAvatar('u2') }

// 两个**真实可加载**且互不相同的图片，用来区分「谁的头像」
const AV_U1 = 'https://i.pravatar.cc/120?img=11'   // 月夜
const AV_U2 = 'https://i.pravatar.cc/120?img=22'   // 来金

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const PORT = 9339
const profile = path.join(os.tmpdir(), 'wb-cdp7-' + Date.now())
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
  await setAvatar('u1', AV_U1)
  await setAvatar('u2', AV_U2)
  console.log('已给 月夜 / 来金 设置不同的钉钉头像\n')

  const ws = new WebSocket(wsUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  let id = 0; const pending = new Map()
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } }
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, m => m.error ? rej(new Error(method + ': ' + JSON.stringify(m.error))) : res(m.result)); ws.send(JSON.stringify({ id: i, method, params })) })
  const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text); return r.result && r.result.value }

  await send('Network.enable'); await send('Page.enable')
  await send('Network.setCacheDisabled', { cacheDisabled: true })
  await send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1100, deviceScaleFactor: 1, mobile: false })
  await send('Network.setCookie', { name: 'wb_session', value: sign({ uid: 'u1', account: 'yueye', name: '月夜', role: 'admin', title: '技术负责人', img: 1, exp: Date.now() + 3600e3 }), domain: new URL(B).hostname, path: '/', httpOnly: true, sameSite: 'Lax' })
  await send('Page.navigate', { url: B + '/' }); await sleep(5000)

  // 页面上所有头像的探针：名字 → src，以及有没有「本该是钉钉头像却没用上」的
  const probe = () => ev(`(() => {
    const rows = Array.from(document.querySelectorAll('img.av')).map(im => ({ n: im.dataset.name, src: im.src, ding: im.dataset.ding === '1' }));
    return JSON.stringify(rows);
  })()`)
  const check = (label, rowsRaw) => {
    const rows = JSON.parse(rowsRaw || '[]')
    const yue = rows.filter(r => r.n === '月夜')
    const lai = rows.filter(r => r.n === '来金')
    const bad = rows.filter(r => r.ding === '1' && !r.src) // 占位：后面按具体 URL 判
    const yueOk = yue.length === 0 || yue.every(r => r.src === AV_U1)
    const laiOk = lai.length === 0 || lai.every(r => r.src === AV_U2)
    const wrong = rows.filter(r => (r.n === '月夜' && r.src !== AV_U1) || (r.n === '来金' && r.src !== AV_U2))
    ck(label + '：头像统一（' + rows.length + ' 个，月夜 ' + yue.length + ' / 来金 ' + lai.length + '）', wrong.length === 0,
      wrong.length ? wrong.map(w => w.n + '→' + w.src).join(' | ') : '')
    return { total: rows.length, wrong: wrong.length }
  }

  console.log('[1] 顶栏（在线成员）')
  check('顶栏', await probe())

  console.log('\n[2] 逐个视图')
  const VIEWS = [['overview', '总览'], ['clients', '客户'], ['projects', '项目'], ['calendar', '日历'],
    ['tasks', '任务'], ['members', '成员'], ['insights', '数据'], ['mcp', 'MCP 接入'], ['settings', '设置'], ['admin', '管理后台']]
  let totalAvatars = 0
  for (const [v, name] of VIEWS) {
    await ev(`WB.go('${v}')`)
    await sleep(v === 'admin' ? 3500 : 1500)
    const r = check(name, await probe())
    totalAvatars += r.total
  }

  console.log('\n[3] 「账号设置」页的本人头像（这次要修的）')
  await ev(`WB.go('settings')`); await sleep(1800)
  const setAv = await ev(`(() => { const im = Array.from(document.querySelectorAll('img.av')).find(x => x.dataset.name === '月夜'); return im ? JSON.stringify({ src: im.src, size: im.style.width }) : 'none'; })()`)
  console.log('    设置页本人头像:', setAv)
  const sa = JSON.parse(setAv === 'none' ? '{}' : setAv)
  ck('设置页显示的是钉钉头像而不是占位图', sa.src === AV_U1, sa.src || '没找到头像元素')

  console.log('\n[4] 管理后台的账号表与动态流')
  await ev(`WB.go('admin')`); await sleep(4000)
  const adminRows = await ev(`(() => {
    const im = Array.from(document.querySelectorAll('img.av'));
    return JSON.stringify({ names: [...new Set(im.map(x => x.dataset.name))], avatars: im.length });
  })()`)
  console.log('    后台出现的头像:', adminRows)
  check('管理后台', await probe())

  console.log('\n[5] 绑定页候选（未登录视角，用 roster 接口单独验）')
  {
    const pend = 'wb_ding_pending=' + encodeURIComponent(sign({ uni: 'u_x', oid: 'o_x', nick: '来金', mob: '139', exp: Date.now() + 600e3 }))
    const r = await fetch(B + '/auth/dingtalk/roster', { headers: { Cookie: pend } })
    const j = await r.json()
    const c = (j.data.candidates || [])[0] || {}
    ck('roster 候选带 avatar_url 字段', 'avatar_url' in c, JSON.stringify(Object.keys(c)))
  }

  const shot = await send('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(path.join(process.cwd(), 'build', 'avatar-everywhere.png'), Buffer.from(shot.data, 'base64'))
  console.log('\n✓ 截图: build/avatar-everywhere.png')
  console.log('（各视图累计检查 ' + totalAvatars + ' 个头像元素）')
} catch (e) {
  console.error('✗ 出错:', e.message); fail++
} finally {
  // 还原成跑之前的真实值（不是一律清空）
  for (const id of Object.keys(savedAv)) await setAvatar(id, savedAv[id])
  const b1 = await getAvatar('u1'), b2 = await getAvatar('u2')
  ck('测试头像已还原为跑之前的真实值', b1 === savedAv.u1 && b2 === savedAv.u2, JSON.stringify({ u1: b1, u2: b2 }))
  console.log('已还原真实头像')
  try { chrome.kill() } catch (e) {}
  await sleep(1000)
  try { fs.rmSync(profile, { recursive: true, force: true }) } catch (e) {}
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项')
  process.exit(fail ? 1 : 0)
}
