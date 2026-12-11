// 浏览器实测「MCP 接入」页（以普通成员桃花身份，看权限收敛后的呈现）
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { ENV, CFG } from '../lib/config.mjs'

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const PORT = 9336
const profile = path.join(os.tmpdir(), 'wb-cdp4-' + Date.now())
const b64u = (b) => Buffer.from(b).toString('base64url')
const sign = (p) => { const b = b64u(JSON.stringify(p)); return b + '.' + b64u(crypto.createHmac('sha256', ENV.SESSION_SECRET).update(b).digest()) }
const memberCookie = sign({ uid: 'u7', account: 'taohua', name: '桃花', role: 'member', title: '技术工程师/讲师', img: 1, exp: Date.now() + 3600e3 })
const adminCookie = 'wb_session=' + encodeURIComponent(sign({ uid: 'u1', account: 'yueye', name: '月夜', role: 'admin', title: '技术负责人', img: 1, exp: Date.now() + 3600e3 }))
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
let pass = 0, fail = 0
const ck = (l, c, d) => { c ? (pass++, console.log('  ✓ ' + l + (d ? '  ' + d : ''))) : (fail++, console.log('  ✗ ' + l + '  ' + (d || ''))) }

const B = CFG.publicOrigin
const mcpCall = async (token, method, params) => {
  const r = await fetch(B + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }) })
  return { status: r.status, json: await r.json().catch(() => null) }
}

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

try {
  await send('Network.enable'); await send('Page.enable')
  await send('Network.setCacheDisabled', { cacheDisabled: true })
  await send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1150, deviceScaleFactor: 1, mobile: false })

  // 自动接受 confirm（重新生成时会弹）
  await send('Page.navigate', { url: B + '/' }); await sleep(500)
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.confirm = () => true;' })

  await send('Network.setCookie', { name: 'wb_session', value: memberCookie, domain: new URL(B).hostname, path: '/', httpOnly: true, sameSite: 'Lax' })
  await send('Page.navigate', { url: B + '/' }); await sleep(4500)

  console.log('[1] 导航里有没有「MCP 接入」')
  const navs = await ev(`JSON.stringify(Array.from(document.querySelectorAll('#nav .nav-i')).map(b => (b.innerText||'').trim() || (b.querySelector('.tip')||{}).innerText))`)
  console.log('    导航项:', navs)
  ck('普通成员导航里有 MCP 接入', (navs || '').includes('MCP 接入'), navs)
  ck('普通成员导航里没有管理后台', !(navs || '').includes('管理后台'), '')

  console.log('\n[2] 进入页面并渲染')
  await ev(`WB.go('mcp')`); await sleep(1200)
  const titles = await ev(`JSON.stringify(Array.from(document.querySelectorAll('#view .sec-title')).map(e => e.innerText.trim()))`)
  console.log('    分区:', titles)
  ck('页面渲染出「在各家 Agent 里怎么接」', (titles || '').includes('各家 Agent'), titles)

  const info = await ev(`JSON.stringify({
    endpoint: (document.querySelector('#view input[readonly]')||{}).value,
    hasGenBtn: /生成我的 Token|重新生成我的 Token/.test(document.body.innerText),
    hasCurl: document.body.innerText.includes('tools/list'),
    copyBtns: document.querySelectorAll('#view button').length,
    okCount: (document.body.innerText.match(/可用/g)||[]).length,
    noCount: (document.body.innerText.match(/不可用/g)||[]).length,
    permLine: (document.body.innerText.match(/\\d+ 项原子权限[^\\n]*/)||[])[0],
    t: document.body.innerText
  })`)
  const i = JSON.parse(info || '{}')
  const T = i.t || ''
  console.log('    页面信息:', JSON.stringify({ ...i, t: undefined }))
  ck('端点显示正确', i.endpoint === B + '/mcp', i.endpoint)
  ck('有生成 Token 按钮', i.hasGenBtn, '')
  ck('有 curl 自检命令', i.hasCurl, '')
  ck('权限摘要正确（桃花按岗位配后 17 项 / 25 个工具）', /17 项原子权限 · 可用工具 25\/35/.test(i.permLine || ''), i.permLine)
  ck('列出了不可用工具及缺失权限', i.noCount >= 10, '不可用标记 ' + i.noCount + ' 处')

  console.log('\n[2b] 应包含的 5 家 Agent，以及应已移除的旧应用')
  // 注意：卡片标题用的 .mini-h 有 text-transform:uppercase，innerText 会变成大写，所以按不区分大小写比对
  const TU = T.toUpperCase()
  for (const name of ['千问办公', 'WorkBuddy', '豆包工作', 'Codex', 'DeepSeek Harness']) {
    ck('包含「' + name + '」的接入说明', TU.includes(name.toUpperCase()), '')
  }
  for (const gone of ['Claude Desktop', 'Claude Code', 'Cursor', 'Cline', 'Cherry Studio']) {
    ck('已移除「' + gone + '」', !TU.includes(gone.toUpperCase()), '')
  }
  ck('千问办公的配置里有 staticHeaders', T.includes('staticHeaders'), '')
  ck('WorkBuddy / 豆包工作的配置里有 headers', T.includes('"headers"'), '')
  ck('Codex 的配置里有 http_headers', T.includes('http_headers'), '')
  ck('DSH 的配置里有 dsh-mcp-client', T.includes('@deepseek-ai/dsh-mcp-client'), '')
  ck('说明了 URL 带 token 的兜底方式', /\?token=/.test(T), '')

  console.log('\n[3] 点「生成我的 Token」')
  await ev(`WB.genMyToken()`); await sleep(3500)
  const tokInfo = await ev(`JSON.stringify({
    shown: /只显示这一次/.test(document.body.innerText),
    tokLen: (document.body.innerText.match(/wb_mcp_member_[0-9a-f]{24}/)||[''])[0].length,
    tok: (document.body.innerText.match(/wb_mcp_member_[0-9a-f]{24}/)||[''])[0],
    cfgHasToken: document.body.innerText.includes('Authorization: Bearer wb_mcp_member_'),
    curlHasToken: (document.body.innerText.match(/Bearer wb_mcp_member_[0-9a-f]{24}/g)||[]).length
  })`)
  const t = JSON.parse(tokInfo || '{}')
  ck('页面上出现了 Token 明文（wb_mcp_member_ + 24 位十六进制）', t.tokLen === 38, '长度 ' + t.tokLen)
  ck('提示「只显示这一次」', t.shown, '')
  ck('配置片段里已填入 Token', t.cfgHasToken, '')
  ck('多处命令都填好了 Token', t.curlHasToken >= 3, t.curlHasToken + ' 处')

  console.log('\n[4] 页面上显示的 Token 真能用')
  if (t.tok) {
    const tl = await mcpCall(t.tok, 'tools/list')
    ck('拿页面上的 Token 调 MCP 通过', tl.status === 200 && tl.json.result.tools.length === 35, tl.status)
    const del = await mcpCall(t.tok, 'tools/call', { name: 'task.delete', arguments: { id: 't1' } })
    ck('越权仍然被拦（403）', del.status === 403, del.status)
  }

  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
  fs.writeFileSync(path.join(process.cwd(), 'build', 'mcp-page.png'), Buffer.from(shot.data, 'base64'))
  console.log('\n✓ 整页截图: build/mcp-page.png')
} catch (e) {
  console.error('✗ 出错:', e.message); fail++
} finally {
  // 清掉本次测试生成的桃花那把（直接删行，保持 MCP 列表干净）
  const SB = { apikey: ENV.SUPABASE_SERVICE_KEY, Authorization: 'Bearer ' + ENV.SUPABASE_SERVICE_KEY }
  const list = await (await fetch(B + '/api/mcp/tokens', { headers: { Cookie: adminCookie } })).json()
  let n = 0
  for (const x of (list.data || [])) if (x.owner_id === 'u7' && /自助接入/.test(x.name)) {
    await fetch(ENV.SUPABASE_URL + '/rest/v1/wb_mcp_tokens?id=eq.' + x.id, { method: 'DELETE', headers: SB }); n++
  }
  console.log('已删除测试产生的桃花的自助 Token ' + n + ' 把')
  try { ws.close() } catch (e) {}
  try { chrome.kill() } catch (e) {}
  await sleep(1200)
  try { fs.rmSync(profile, { recursive: true, force: true }) } catch (e) {}
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项')
  process.exit(fail ? 1 : 0)
}
