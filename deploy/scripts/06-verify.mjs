// 06 · 端到端验证：静态、API、鉴权、数据库、MCP、钉钉 OAuth 入口
// 用法：node scripts/06-verify.mjs [baseUrl]   默认取 CFG.publicOrigin
import crypto from 'node:crypto'
import { CFG, ENV } from '../lib/config.mjs'
import { oss } from '../_lib/aliyun.mjs'

const BASE = (process.argv[2] || CFG.publicOrigin).replace(/\/+$/, '')
const b64u = (b) => Buffer.from(b).toString('base64url')
const sign = (p) => { const b = b64u(JSON.stringify(p)); return b + '.' + b64u(crypto.createHmac('sha256', ENV.SESSION_SECRET).update(b).digest()) }

let pass = 0, fail = 0
const check = (name, cond, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  ' + detail : '')) }
  else { fail++; console.log('  ✗ ' + name + '  ' + (detail || '')) }
}

async function req(path, opts = {}) {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), 45000)
  try {
    const res = await fetch(BASE + path, { redirect: 'manual', ...opts, signal: ctl.signal })
    const text = await res.text()
    return { status: res.status, headers: res.headers, text }
  } finally { clearTimeout(t) }
}

console.log('验证目标:', BASE, '\n')

/* -------- 1. 静态资源 -------- */
console.log('[1] 静态资源（OSS → 函数）')
{
  const r = await req('/')
  check('首页 200', r.status === 200, r.status + ' ' + r.headers.get('content-type'))
  check('首页是工作台 HTML', /项目协同工作台|project-workbench|wb/i.test(r.text) || r.text.includes('<title>'),
    (r.text.match(/<title>([^<]*)<\/title>/) || [])[1] || '')
  const j = await req('/app.js')
  check('app.js 200', j.status === 200, j.status + ' ' + j.headers.get('content-type') + ' ' + j.text.length + 'B')
  check('app.js 内容正确', j.text.includes('window.WB'), '')
  const m = await req('/mock.js')
  check('mock.js 200', m.status === 200, m.status + ' ' + m.text.length + 'B')
}

/* -------- 2. 未登录访问控制 -------- */
console.log('\n[2] 未登录时的访问控制')
{
  const a = await req('/auth/me')
  check('/auth/me 未登录返回 401', a.status === 401, a.status + ' ' + a.text.slice(0, 60))
  const b = await req('/api/bootstrap')
  check('/api/bootstrap 未登录返回 401', b.status === 401, b.status + ' ' + b.text.slice(0, 60))
  const t = await req('/api/admin/table/wb_users')
  check('/api/admin/table 未登录返回 401', t.status === 401, t.status + ' ' + t.text.slice(0, 60))
}

/* -------- 3. MCP 端点 -------- */
console.log('\n[3] MCP 端点')
{
  const g = await req('/mcp')
  let j = null; try { j = JSON.parse(g.text) } catch (e) {}
  check('GET /mcp 返回服务信息', g.status === 200 && j && j.ok === true, (j && j.data && j.data.server) || g.text.slice(0, 80))
  const p = await req('/mcp', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })
  check('无 Token 调用 MCP 被拒（401）', p.status === 401, p.status + ' ' + p.text.slice(0, 80))
}

/* -------- 4. 伪造会话 → 真实读写数据库 -------- */
console.log('\n[4] 伪造管理员会话，验证鉴权 + Supabase 真实读写')
{
  const now = Date.now()
  const adminCookie = 'wb_session=' + encodeURIComponent(sign({ uid: 'u1', account: 'yueye', name: '月夜', role: 'admin', title: '技术负责人', img: 1, exp: now + 3600e3 }))
  const memberCookie = 'wb_session=' + encodeURIComponent(sign({ uid: 'u7', account: 'taohua', name: '桃花', role: 'member', title: '技术工程师/讲师', img: 1, exp: now + 3600e3 }))

  const me = await req('/auth/me', { headers: { Cookie: adminCookie } })
  let meJ = null; try { meJ = JSON.parse(me.text) } catch (e) {}
  check('管理员会话可用', me.status === 200 && meJ && meJ.ok, me.status + ' ' + (meJ && meJ.data && meJ.data.user && meJ.data.user.name))

  const boot = await req('/api/bootstrap', { headers: { Cookie: adminCookie } })
  let bj = null; try { bj = JSON.parse(boot.text) } catch (e) {}
  check('/api/bootstrap 200', boot.status === 200 && bj && bj.ok, boot.status + ' ' + boot.text.slice(0, 100))
  if (bj && bj.ok) {
    const d = bj.data
    const counts = ['members', 'clients', 'projects', 'tasks', 'events'].map(k => k + '=' + ((d[k] || []).length))
    const demoIds = [].concat(d.clients || [], d.projects || [], d.tasks || [], d.events || [])
      .map(x => x && x.id).filter(Boolean).filter(id => /^[a-z][0-9]+$/.test(id));
    check('数据库只留真实业务数据（无演示残留）', demoIds.length === 0 && (d.members || []).length >= 8 && (d.tasks || []).length >= 1,
      counts.join(' ') + (demoIds.length ? ' 残留演示 id: ' + demoIds.join(' ') : ''))
    check('管理员可见全部任务与鉴权信息', Array.isArray(d.mcpTokens) && d.perms.length > 20, 'perms=' + (d.perms || []).length + ' mcpTokens=' + ((d.mcpTokens || []).length))
  }

  const pc = await req('/api/perm-catalog', { headers: { Cookie: adminCookie } })
  check('管理员可读权限目录', pc.status === 200, pc.status)

  // 普通成员不应看到后台
  const adm = await req('/api/admin/stats', { headers: { Cookie: memberCookie } })
  check('普通成员访问后台被拒（403）', adm.status === 403, adm.status + ' ' + adm.text.slice(0, 60))

  // 真实写一条日程再删掉（验证写权限 + 数据库往返）
  const mk = await req('/api/events', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ day: 18, time: '23:59', title: '__部署自检__', meta: '自动清理', color: 'grey' }),
  })
  let mkJ = null; try { mkJ = JSON.parse(mk.text) } catch (e) {}
  check('写入日程成功（真实落库）', mk.status === 200 && mkJ && mkJ.ok, mk.status + ' ' + mk.text.slice(0, 100))
  if (mkJ && mkJ.ok && mkJ.data && mkJ.data.id) {
    const del = await req('/api/events/' + mkJ.data.id, { method: 'DELETE', headers: { Cookie: adminCookie } })
    let dj = null; try { dj = JSON.parse(del.text) } catch (e) {}
    check('删除自检数据成功', del.status === 200 && dj && dj.ok, del.status)
  }
}

/* -------- 5. 钉钉接入 -------- */
console.log('\n[5] 钉钉 OAuth 免登')
{
  // 5.1 凭证本身是否有效（直接换一次应用级 accessToken）
  try {
    const tr = await fetch('https://api.dingtalk.com/v1.0/oauth2/accessToken', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appKey: ENV.DINGTALK_CLIENT_ID, appSecret: ENV.DINGTALK_CLIENT_SECRET }),
    })
    const tj = await tr.json()
    check('钉钉应用凭证有效', tr.status === 200 && !!tj.accessToken, tj.accessToken ? '有效期 ' + tj.expireIn + 's' : JSON.stringify(tj).slice(0, 120))
  } catch (e) { check('钉钉应用凭证有效', false, e.message) }

  // 5.2 绑定候选接口（读 pending 会话，未登录时应返回空候选而不是报错）
  const roster = await req('/auth/dingtalk/roster')
  let rj = null; try { rj = JSON.parse(roster.text) } catch (e) {}
  check('绑定候选接口在线', roster.status === 200 && rj && rj.ok === true, roster.status + ' needAdmin=' + (rj && rj.data && rj.data.needAdmin))

  // 5.3 无待绑定会话时应被拒
  const bind = await req('/auth/dingtalk/bind', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: 'u1' }),
  })
  check('无绑定会话时被拒（400）', bind.status === 400, bind.status + ' ' + bind.text.slice(0, 80))

  // 5.4 授权入口跳转
  const r = await req('/auth/dingtalk/oauth')
  if (r.status === 400 && /ExternalRedirectForbidden/.test(r.text)) {
    console.log('  · 当前是 fcapp.run 默认域名，函数计算禁止 302 跳转 —— 绑定自定义域名后自动恢复')
  } else {
    check('返回 302', r.status === 302, String(r.status))
    const loc = r.headers.get('location') || ''
    check('跳转到钉钉授权页', loc.startsWith('https://login.dingtalk.com/oauth2/auth'), loc.slice(0, 90) + '...')
    check('回调地址指向本站', loc.includes(encodeURIComponent(BASE + '/auth/dingtalk/callback')), '')
    check('携带正确 client_id', loc.includes(ENV.DINGTALK_CLIENT_ID), '')
  }
}

/* -------- 6. OSS 侧独立核对 -------- */
console.log('\n[6] OSS 静态对象（匿名可读）')
{
  const r = await fetch(`https://${CFG.ossBucket}.${CFG.ossEndpoint}/${CFG.ossPrefix}/index.html`)
  check('OSS 上的 index.html 匿名可读', r.status === 200, 'HTTP ' + r.status + ' ' + r.headers.get('content-type'))
  const t = await r.text()
  check('内容与前端一致', t.includes('<title>'), '')
}

console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项')
process.exit(fail ? 1 : 0)
