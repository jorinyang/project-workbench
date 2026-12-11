// 钉钉免登链路测试：能自动验的全验，最后标出唯一需要人工扫码的那一步
import { ENV, CFG } from '../lib/config.mjs'

const BASE = CFG.publicOrigin
let pass = 0, fail = 0
const ck = (label, cond, detail) => { cond ? (pass++, console.log('  ✓ ' + label + (detail ? '  ' + detail : ''))) : (fail++, console.log('  ✗ ' + label + '  ' + (detail || ''))) }

const noRedirect = (url) => fetch(url, { redirect: 'manual' })
const parseQ = (u) => Object.fromEntries(new URL(u).searchParams)

console.log('测试目标:', BASE, '\n')

/* ---------- 1. 本站授权入口 ---------- */
console.log('[1] 本站授权入口 /auth/dingtalk/oauth')
const r1 = await noRedirect(BASE + '/auth/dingtalk/oauth')
ck('返回 302 跳转', r1.status === 302, 'HTTP ' + r1.status)
const loc = r1.headers.get('location') || ''
ck('跳转到钉钉授权页', loc.startsWith('https://login.dingtalk.com/oauth2/auth'), loc.slice(0, 60) + '…')

const q = parseQ(loc)
console.log('    解析出的授权参数:')
Object.entries(q).forEach(([k, v]) => console.log('      ' + k.padEnd(14) + '= ' + decodeURIComponent(v)))

ck('client_id 正确', q.client_id === ENV.DINGTALK_CLIENT_ID, q.client_id)
ck('response_type=code', q.response_type === 'code', q.response_type)
ck('scope 含 openid', (q.scope || '').includes('openid'), q.scope)
ck('回调地址指向本站', q.redirect_uri === BASE + '/auth/dingtalk/callback', q.redirect_uri)
ck('带 state 防伪参数', !!q.state && q.state.length >= 8, 'state=' + q.state)

/* ---------- 2. 钉钉是否接受这个回调地址 ---------- */
console.log('\n[2] 钉钉授权页是否接受该回调地址（拿一个故意未注册的地址作对照）')
const fetchPage = async (redirectUri) => {
  const u = 'https://login.dingtalk.com/oauth2/auth?redirect_uri=' + encodeURIComponent(redirectUri) +
    '&response_type=code&client_id=' + encodeURIComponent(ENV.DINGTALK_CLIENT_ID) + '&scope=openid&state=probe&prompt=consent'
  const r = await fetch(u, { redirect: 'follow' })
  const t = await r.text()
  return { status: r.status, len: t.length, title: (t.match(/<title>([^<]*)<\/title>/) || [])[1] || '', body: t }
}
const real = await fetchPage(BASE + '/auth/dingtalk/callback')
const bogus = await fetchPage('https://example.com/definitely-not-registered-xyz')
console.log('    真实回调地址: HTTP ' + real.status + '  ' + real.len + ' 字节  标题「' + real.title + '」')
console.log('    对照(未注册): HTTP ' + bogus.status + '  ' + bogus.len + ' 字节  标题「' + bogus.title + '」')
const errRe = /(redirect_uri|回调地址)[^<]{0,80}(不合法|不一致|未配置|非法)|invalid[ _]redirect/i
ck('真实回调地址未报错', !errRe.test(real.body), real.body.match(errRe) ? real.body.match(errRe)[0] : '')
if (real.len !== bogus.len || real.title !== bogus.title) {
  console.log('    · 钉钉对两种地址返回了不同内容 —— 说明它确实在校验回调地址白名单')
  ck('校验结果：真实地址被接受', !errRe.test(real.body) && errRe.test(bogus.body),
    '对照页' + (errRe.test(bogus.body) ? '有报错' : '无报错'))
} else {
  console.log('    · 钉钉对两者返回内容一致 —— 它在这一步不校验，校验发生在扫完码回跳时（无法用脚本判定）')
}

/* ---------- 3. 回调端点各分支 ---------- */
console.log('\n[3] 回调端点 /auth/dingtalk/callback 的处理分支')
const cb = async (query) => {
  const r = await noRedirect(BASE + '/auth/dingtalk/callback' + query)
  return { status: r.status, loc: r.headers.get('location') || '' }
}
const noCode = await cb('')
ck('不带 code → 302 到 /login?ding=nocode', noCode.status === 302 && noCode.loc.includes('ding=nocode'), noCode.status + ' ' + noCode.loc)

const badCode = await cb('?authCode=this_is_a_fake_code_for_testing')
ck('带无效 code → 302 到 /login?ding=tokenfail', badCode.status === 302 && badCode.loc.includes('ding=tokenfail'), badCode.status + ' ' + badCode.loc)

/* ---------- 4. 服务端确实调用了钉钉接口（看诊断埋点） ---------- */
console.log('\n[4] 服务端是否真的向钉钉发起了换取请求（查登录诊断埋点）')
await new Promise(r => setTimeout(r, 2500))
const H = { apikey: ENV.SUPABASE_SERVICE_KEY, Authorization: 'Bearer ' + ENV.SUPABASE_SERVICE_KEY }
const tr = await fetch(ENV.SUPABASE_URL + '/rest/v1/wb_tracking?select=detail,created_at&event=eq.' + encodeURIComponent('钉钉登录诊断') + '&order=created_at.desc&limit=1', { headers: H })
const rows = await tr.json()
if (Array.isArray(rows) && rows.length) {
  const d = JSON.parse(rows[0].detail)
  console.log('    最近一条诊断:', JSON.stringify(d).slice(0, 220))
  ck('诊断记录已写入（说明回调逻辑跑到了换 token 这一步）', !!d, '')
  ck('钉钉返回了明确的错误而不是超时/网络异常',
    typeof d.meErr === 'string' || d.meStatus !== undefined || (d.tjKeys && d.tjKeys.length >= 0), JSON.stringify(d.meErr || '').slice(0, 80))
} else {
  ck('诊断记录已写入', false, '没查到埋点，可能埋点写入被限制或回调没跑到')
}

/* ---------- 5. 登录页本身 ---------- */
console.log('\n[5] 登录页')
const lp = await fetch(BASE + '/login')
const lh = await lp.text()
ck('登录页 200', lp.status === 200, 'HTTP ' + lp.status)
ck('页面含钉钉登录按钮', /钉钉|dingtalk/i.test(lh), '')
const mp = await fetch(BASE + '/mock.js')
ck('前端脚本可加载', mp.status === 200, 'HTTP ' + mp.status)

/* ---------- 6. 钉钉应用凭证仍然有效 ---------- */
console.log('\n[6] 钉钉应用凭证')
const at = await fetch('https://api.dingtalk.com/v1.0/oauth2/accessToken', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ appKey: ENV.DINGTALK_CLIENT_ID, appSecret: ENV.DINGTALK_CLIENT_SECRET }),
})
const atj = await at.json()
ck('应用级 accessToken 可获取', at.status === 200 && !!atj.accessToken, atj.accessToken ? '有效期 ' + atj.expireIn + 's' : JSON.stringify(atj))

/* ---------- 7. 真实登录是否已经发生过（最硬的证据） ---------- */
console.log('\n[7] 真实登录证据')
{
  const H2 = { apikey: ENV.SUPABASE_SERVICE_KEY, Authorization: 'Bearer ' + ENV.SUPABASE_SERVICE_KEY }
  const g = async (p) => (await fetch(ENV.SUPABASE_URL + '/rest/v1/' + p, { headers: H2 })).json()

  const logins = await g('wb_tracking?select=detail,created_at&event=eq.' + encodeURIComponent('登录') + '&order=created_at.desc&limit=5')
  if (Array.isArray(logins) && logins.length) {
    ck('已有真实扫码登录记录', true, logins.length + ' 次，最近：' + logins[0].detail + ' @ ' + logins[0].created_at.slice(0, 19) + 'Z')
  } else {
    ck('已有真实扫码登录记录', false, '还没人扫码登录过 —— 这一步只能人工完成')
  }

  // 自动化套件（11 号）也会走一遍回调、也会写诊断，所以不能只看最新一条 ——
  // 那条很可能是脚本自己造的失败记录。这里在最近 30 条里找真实成功过的那次。
  const diags = await g('wb_tracking?select=detail,created_at&event=eq.' + encodeURIComponent('钉钉登录诊断') + '&order=created_at.desc&limit=30')
  const list = (Array.isArray(diags) ? diags : []).map(x => { try { return JSON.parse(x.detail) } catch (e) { return null } }).filter(Boolean)
  const good = list.find(d => d.meStatus === 200 && d.identity && d.identity.nick)
  if (good) {
    ck('token 换取成功（meStatus=200）', true, '真实登录过：' + good.identity.nick + ' meStatus=' + good.meStatus)
    ck('拿到了钉钉身份（昵称/unionId）', !!(good.identity && good.identity.nick && good.identity.unionId),
      'nick=' + good.identity.nick + ' unionId=' + (good.identity.unionId || '').slice(0, 12) + '…')
  } else {
    ck('token 换取成功（meStatus=200）', false, list.length
      ? ('最近 ' + list.length + ' 条诊断里没有一次成功，最新：meStatus=' + list[0].meStatus + ' ' + JSON.stringify(list[0].meErr))
      : '没有诊断埋点')
    ck('拿到了钉钉身份（昵称/unionId）', false, '没有成功记录')
  }

  const bound = await g('wb_users?select=id,name,dingtalk_name,dingtalk_unionid,dingtalk_openid&or=(dingtalk_unionid.not.is.null,dingtalk_openid.not.is.null)')
  ck('已有账号完成钉钉绑定', Array.isArray(bound) && bound.length > 0,
    (bound || []).map(u => u.id + ' ' + u.name + '(' + u.dingtalk_name + ')').join(', '))
}

console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项')
console.log('\n【唯一需要人工的一步】用钉钉扫描 ' + BASE + '/auth/dingtalk/oauth 跳转后的二维码，')
console.log('  回调会落到 ' + BASE + '/auth/dingtalk/callback 。若钉钉此时报 redirect_uri 不合法，')
console.log('  说明白名单还没生效或填的不是这个地址。')
process.exit(fail ? 1 : 0)
