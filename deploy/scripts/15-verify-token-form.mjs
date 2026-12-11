// 浏览器实测 MCP Token 编辑/创建表单：能否看到「绑定账号当前能用哪些工具」
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { ENV, CFG } from '../lib/config.mjs'

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const PORT = 9337
const profile = path.join(os.tmpdir(), 'wb-cdp5-' + Date.now())
const B = CFG.publicOrigin
const b64u = (b) => Buffer.from(b).toString('base64url')
const sign = (p) => { const b = b64u(JSON.stringify(p)); return b + '.' + b64u(crypto.createHmac('sha256', ENV.SESSION_SECRET).update(b).digest()) }
const cookie = sign({ uid: 'u1', account: 'yueye', name: '月夜', role: 'admin', title: '技术负责人', img: 1, exp: Date.now() + 3600e3 })
const adminCookie = 'wb_session=' + encodeURIComponent(cookie)
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
let pass = 0, fail = 0
const ck = (l, c, d) => { c ? (pass++, console.log('  ✓ ' + l + (d ? '  ' + d : ''))) : (fail++, console.log('  ✗ ' + l + '  ' + (d || ''))) }

const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--mute-audio', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: 'ignore', windowsHide: true })
let wsUrl = null
for (let i = 0; i < 40; i++) {
  try { const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); const p = l.find(t => t.type === 'page'); if (p && p.webSocketDebuggerUrl) { wsUrl = p.webSocketDebuggerUrl; break } } catch (e) {}
  await sleep(500)
}
if (!wsUrl) { console.error('✗ Chrome 没起来'); chrome.kill(); process.exit(1) }
const ws = new WebSocket(wsUrl)
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
let id = 0; const pending = new Map()
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } }
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, m => m.error ? rej(new Error(method + ': ' + JSON.stringify(m.error))) : res(m.result)); ws.send(JSON.stringify({ id: i, method, params })) })
const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text); return r.result && r.result.value }

// 读当前表单里「绑定账号 X 当前可用 N / 35」那行摘要
const summary = () => ev(`(() => { const b = document.querySelector('#scope-box'); if (!b) return 'no-box'; const m = b.innerText.match(/(绑定账号[^\\n]*|未绑定账号[^\\n]*)/); return m ? m[1].replace(/\\s+/g,' ').trim() : 'no-summary'; })()`)
const scopeStats = () => ev(`JSON.stringify({ total: document.querySelectorAll('.scope-cb').length, disabled: document.querySelectorAll('.scope-cb[disabled]').length, checked: document.querySelectorAll('.scope-cb:checked').length })`)

try {
  await send('Network.enable'); await send('Page.enable')
  await send('Network.setCacheDisabled', { cacheDisabled: true })
  await send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1100, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url: B + '/' }); await sleep(400)
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.confirm = () => true;' })
  await send('Network.setCookie', { name: 'wb_session', value: cookie, domain: new URL(B).hostname, path: '/', httpOnly: true, sameSite: 'Lax' })
  await send('Page.navigate', { url: B + '/' }); await sleep(4500)
  await ev(`WB.go('admin')`); await sleep(4500)
  await ev(`WB.jumpTo('MCP 协同')`); await sleep(1500)

  console.log('[1] 打开创建表单')
  await ev(`WB.newToken()`); await sleep(800)
  const s0 = await summary()
  console.log('    默认（未绑定，member）：', s0)
  ck('给出了"未绑定"的可用工具数', /未绑定账号/.test(s0) && /\d+ \/ 35/.test(s0), s0)
  const st0 = JSON.parse(await scopeStats())
  ck('35 个工具都渲染出来', st0.total === 35, JSON.stringify(st0))
  ck('未绑定时按普通成员默认权限，部分工具标红禁用', st0.disabled === 12, JSON.stringify(st0))

  console.log('\n[2] 切换绑定账号 → 摘要与可用性实时跟随')
  for (const [uid, name, expect] of [['u8', '姜力', 27], ['u2', '来金', 24], ['u3', '张巍', 25], ['u1', '月夜', 35], ['u6', '子枝', 25]]) {
    await ev(`document.getElementById('cf-owner_id').value='${uid}'; WB.mcpScopeRefresh();`)
    await sleep(250)
    const s = await summary()
    const ok = new RegExp(name + '[^\\n]*' + expect + '\\D+35|' + expect + '\\D+35').test(s) && s.includes(name)
    ck('绑定「' + name + '」→ ' + expect + '/35', ok, s)
  }

  console.log('\n[3] 管理员绑定 → 全部工具可选')
  await ev(`document.getElementById('cf-owner_id').value='u1'; WB.mcpScopeRefresh();`)
  await sleep(250)
  const stAdmin = JSON.parse(await scopeStats())
  ck('绑定管理员后没有禁用项', stAdmin.disabled === 0, JSON.stringify(stAdmin))

  console.log('\n[4] 禁用的工具会写明缺哪个权限')
  await ev(`document.getElementById('cf-owner_id').value='u2'; WB.mcpScopeRefresh();`)
  await sleep(250)
  const hint = await ev(`(() => { const l = document.querySelector('.scope-cb[disabled]'); return l ? l.closest('label').innerText.replace(/\\s+/g,' ').trim() : '无'; })()`)
  console.log('    示例:', hint)
  ck('标红了不可用工具并写明缺失权限', /缺\s+\S+/.test(hint), hint)

  console.log('\n[5] 存一把 Token 再走「编辑」，验证编辑态同样能看到')
  await ev(`document.getElementById('cf-name').value='__自检临时__'; WB.saveToken('')`)
  await sleep(3000)
  await ev(`WB.closeModal(); WB.loadAdmin()`); await sleep(2500)
  await ev(`WB.jumpTo('MCP 协同')`); await sleep(1200)
  const clicked = await ev(`(() => { const tr = Array.from(document.querySelectorAll('#view table tr')).find(r => r.innerText.includes('__自检临时__')); if (!tr) return 'no-row'; const b = Array.from(tr.querySelectorAll('button')).find(x => x.innerText.trim() === '编辑'); if (!b) return 'no-btn'; b.click(); return 'ok'; })()`)
  ck('在列表里找到并点开了「编辑」', clicked === 'ok', clicked)
  await sleep(900)
  const title = await ev(`(document.body.innerText.match(/编辑 MCP Token[^\\n]*/)||[''])[0]`)
  const sEdit = await summary()
  console.log('    标题:', title)
  console.log('    摘要:', sEdit)
  ck('编辑态弹窗标题正确', /编辑 MCP Token/.test(title), title)
  ck('编辑态能看到绑定账号的可用工具数（就是这次要修的）', /绑定账号/.test(sEdit) && /24\s*\/\s*35|\b24\b/.test(sEdit), sEdit)
  ck('编辑态保留了预填的绑定账号', (await ev(`document.getElementById('cf-owner_id').value`)) === 'u2', '')

  const shot = await send('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(path.join(process.cwd(), 'build', 'token-form.png'), Buffer.from(shot.data, 'base64'))
  console.log('\n✓ 截图: build/token-form.png')
} catch (e) {
  console.error('✗ 出错:', e.message); fail++
} finally {
  const SB = { apikey: ENV.SUPABASE_SERVICE_KEY, Authorization: 'Bearer ' + ENV.SUPABASE_SERVICE_KEY }
  const list = await (await fetch(B + '/api/mcp/tokens', { headers: { Cookie: adminCookie } })).json()
  let n = 0
  for (const x of (list.data || [])) if (/自检临时/.test(x.name)) { await fetch(ENV.SUPABASE_URL + '/rest/v1/wb_mcp_tokens?id=eq.' + x.id, { method: 'DELETE', headers: SB }); n++ }
  const after = await (await fetch(B + '/api/mcp/tokens', { headers: { Cookie: adminCookie } })).json()
  console.log('\n已删除自检临时 Token ' + n + ' 把；MCP 列表剩余 ' + ((after.data || []).length) + ' 把')
  try { ws.close() } catch (e) {}
  try { chrome.kill() } catch (e) {}
  await sleep(1200)
  try { fs.rmSync(profile, { recursive: true, force: true }) } catch (e) {}
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项')
  process.exit(fail ? 1 : 0)
}
