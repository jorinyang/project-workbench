// 守望并自动收尾：轮询等待「DNS 解析就绪」或「换用新 AK」，一旦满足就把剩余步骤全部跑完。
// 用法：node scripts/watch-and-finish.mjs [最多守望分钟数，默认 45]
// 日志：deploy/build/watch.log
import fs from 'node:fs'
import path from 'node:path'
import dnsp from 'node:dns/promises'
import { execFileSync } from 'node:child_process'
import { CFG, ENV, BUILD, DEPLOY_DIR } from '../lib/config.mjs'

const MINUTES = Number(process.argv[2] || 45)
const LOG = path.join(BUILD, 'watch.log')
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const log = (m) => {
  const line = `[${new Date().toLocaleString('zh-CN')}] ${m}`
  console.log(line)
  try { fs.appendFileSync(LOG, line + '\n') } catch (e) {}
}

const run = (file, args = []) => {
  log('▶ 执行 ' + file + ' ' + args.join(' '))
  try {
    const out = execFileSync(process.execPath, ['--dns-result-order=ipv4first', path.join(HERE, file), ...args],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024 })
    out.split('\n').filter(l => l.trim()).forEach(l => log('   ' + l))
    return true
  } catch (e) {
    const o = ((e.stdout || '') + (e.stderr || '')).split('\n').filter(l => l.trim())
    o.slice(-25).forEach(l => log('   ! ' + l))
    return false
  }
}

// 等待条件 1：.env.local 里填了新 AK，且 DNS 写权限可用
const hasNewAk = () => {
  try {
    const t = fs.readFileSync(path.join(DEPLOY_DIR, '.env.local'), 'utf8')
    const g = (k) => (t.match(new RegExp('^' + k + '=(.*)$', 'm')) || [])[1]?.trim()
    return !!(g('ALIYUN_AK') && g('ALIYUN_SK'))
  } catch (e) { return false }
}
// 等待条件 2：wb.example.com 已解析到函数计算接入点
const resolvesToFc = async () => {
  try {
    const r = await dnsp.resolveCname(CFG.domain)
    return r.some(v => v.toLowerCase().startsWith(CFG.accountId + '.'))
  } catch (e) { return false }
}

log('守望启动：等待「新 AK」或「wb.example.com 解析到 ' + CFG.accountId + '.' + CFG.region + '.fc.aliyuncs.com」')
log('最长守望 ' + MINUTES + ' 分钟，每 60 秒检查一次')

const deadline = Date.now() + MINUTES * 60e3
let done = false
while (Date.now() < deadline) {
  if (hasNewAk()) {
    log('检测到 .env.local 已配置新的 ALIYUN_AK —— 走全自动路径')
    const a = run('05-bind-domain.mjs')
    if (a) {
      const b = run('04-cert.mjs')
      const c = b && run('05-bind-domain.mjs')
      if (c) { run('06-verify.mjs'); run('07-verify-mcp.mjs'); done = true }
    }
    if (done) break
    log('全自动路径未成功，继续守望…')
  } else if (await resolvesToFc()) {
    log('检测到 wb.example.com 已解析到函数计算 —— 手工 CNAME 路径，开始收尾')
    const a = run('05-bind-domain.mjs')                 // 纯 HTTP 先接通
    const b = a && run('04-cert.mjs', ['--http01'])     // HTTP-01 签证书
    const c = b && run('05-bind-domain.mjs')            // 升级 HTTPS
    if (c) { run('06-verify.mjs', ['https://' + CFG.domain]); run('07-verify-mcp.mjs', ['https://' + CFG.domain]); done = true }
    if (done) break
    log('收尾未成功，继续守望…')
  }
  await new Promise(r => setTimeout(r, 60000))
}

if (done) log('★ 全部完成')
else log('守望结束：条件始终未满足（既没有新 AK，wb.example.com 也没解析过来）')
