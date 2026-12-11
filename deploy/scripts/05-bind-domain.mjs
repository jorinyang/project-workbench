// 05 · 绑定 wb.example.com：先加 DNS 解析（FC 会校验域名已指向它），再绑自定义域名
import { acs3, rpc } from '../_lib/aliyun.mjs'
import { CFG, BUILD } from '../lib/config.mjs'
import fs from 'node:fs'
import path from 'node:path'
import dnsp from 'node:dns/promises'

const HOST = CFG.fcEndpoint
const VER = '2023-03-30'
const H = (action) => ({ 'x-acs-action': action, 'x-acs-version': VER })
const CERT_DIR = path.join(BUILD, 'cert')
const ZONE = 'example.com'
const RR = CFG.domain.slice(0, -(ZONE.length + 1))   // wb
const CNAME_TARGET = `${CFG.accountId}.${CFG.region}.fc.aliyuncs.com`

/* ============ 第 1 步：DNS 解析（必须早于绑定自定义域名）============ */
console.log('【1/3】配置 DNS 解析')
const list = await rpc('alidns.aliyuncs.com', 'DescribeDomainRecords', '2015-01-09', {
  DomainName: ZONE, RRKeyWord: RR, TypeKeyWord: 'CNAME', PageSize: 100,
})
if (!list.ok) { console.error('✗ 读取 DNS 记录失败:', list.text.slice(0, 300)); process.exit(1) }
const recs = (list.json.DomainRecords && list.json.DomainRecords.Record) || []
const mine = recs.filter(r => r.RR === RR)

if (mine.length === 0) {
  const add = await rpc('alidns.aliyuncs.com', 'AddDomainRecord', '2015-01-09', {
    DomainName: ZONE, RR, Type: 'CNAME', Value: CNAME_TARGET,
  })
  if (!add.ok) { console.error('✗ 添加 DNS 解析失败:', add.text.slice(0, 400)); process.exit(1) }
  console.log(`  ✓ 已添加 ${RR}.${ZONE} CNAME ${CNAME_TARGET}`)
} else if (mine[0].Value !== CNAME_TARGET) {
  const upd = await rpc('alidns.aliyuncs.com', 'UpdateDomainRecord', '2015-01-09', {
    RecordId: mine[0].RecordId, RR, Type: 'CNAME', Value: CNAME_TARGET,
  })
  if (!upd.ok) { console.error('✗ 更新 DNS 解析失败:', upd.text.slice(0, 400)); process.exit(1) }
  console.log(`  ✓ 已更新 ${RR}.${ZONE} → ${CNAME_TARGET}（原值 ${mine[0].Value}）`)
} else {
  console.log(`  · 解析已存在且正确：${RR}.${ZONE} → ${CNAME_TARGET}`)
}

/* ============ 第 2 步：等待解析生效（FC 会校验）============ */
console.log('\n【2/3】等待解析生效（函数计算绑定前会校验域名已指向接入点）')
let resolved = false
for (let i = 0; i < 60; i++) {
  try {
    const r = await dnsp.resolveCname(CFG.domain)
    if (r.some(v => v.toLowerCase().startsWith(CFG.accountId + '.'))) { resolved = true; console.log('  ✓ 已生效:', r.join(', ')); break }
    if (r.length) console.log('  · 当前解析:', r.join(', '))
  } catch (e) { /* 尚未生效 */ }
  if (i % 6 === 5) console.log(`  · 等待中… ${(i + 1) * 10}s`)
  await new Promise(r => setTimeout(r, 10000))
}
if (!resolved) {
  console.error('✗ 解析在 10 分钟内未生效。DNS 生效可能需要几分钟到几十分钟，稍后重跑本脚本即可（幂等）。')
  process.exit(1)
}

/* ============ 第 3 步：绑定自定义域名 ============ */
console.log('\n【3/3】绑定函数计算自定义域名')

// 证书可能还不存在（首次部署时先用 HTTP 让域名可访问，签完证书再跑一遍本脚本升级到 HTTPS）
const certFile = path.join(CERT_DIR, 'fullchain.pem')
const keyFile = path.join(CERT_DIR, 'privkey.pem')
let certConfig = null
if (fs.existsSync(certFile) && fs.existsSync(keyFile)) {
  const certPem = fs.readFileSync(certFile, 'utf8').trim()
  const keyPem = fs.readFileSync(keyFile, 'utf8').trim()
  if (!certPem.includes('BEGIN CERTIFICATE')) throw new Error('证书文件不完整: ' + certFile)
  if (!/BEGIN (RSA )?PRIVATE KEY/.test(keyPem)) throw new Error('私钥格式不被函数计算接受（必须是 RSA）: ' + keyFile)
  certConfig = { certName: CFG.domain + '-letsencrypt', certificate: certPem, privateKey: keyPem }
  console.log('  · 已载入证书，将启用 HTTPS')
} else {
  console.log('  · 尚无证书，先以纯 HTTP 模式绑定（签完证书后再跑一次本脚本即可升级到 HTTPS）')
}

const body = {
  domainName: CFG.domain,
  protocol: certConfig ? 'HTTP,HTTPS' : 'HTTP',
  routeConfig: {
    routes: [{
      path: '/*',
      functionName: CFG.fcFunction,
      qualifier: 'LATEST',
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'],
    }],
  },
  ...(certConfig ? { certConfig } : {}),
}

const existing = await acs3('GET', HOST, `/2023-03-30/custom-domains/${CFG.domain}`, { headers: H('GetCustomDomain') })

// 函数计算侧也会校验域名解析，DNS 生效有延迟时会报 DomainNameNotResolved，这里重试
let lastErr = ''
for (let attempt = 0; attempt < 12; attempt++) {
  const r = existing.status === 200
    ? await acs3('PUT', HOST, `/2023-03-30/custom-domains/${CFG.domain}`, { headers: H('UpdateCustomDomain'), body })
    : await acs3('POST', HOST, '/2023-03-30/custom-domains', { headers: H('CreateCustomDomain'), body })

  if (r.ok) {
    console.log('  ✓ 已' + (existing.status === 200 ? '更新' : '创建') + '自定义域名', CFG.domain, certConfig ? '（已启用 HTTPS）' : '（纯 HTTP）')
    lastErr = ''
    break
  }
  lastErr = r.text
  if (/DomainNameNotResolved/.test(r.text)) {
    console.log(`  · 函数计算尚未解析到该域名，等待中… (${attempt + 1}/12)`)
    await new Promise(res => setTimeout(res, 30000))
    continue
  }
  break
}
if (lastErr) { console.error('  ✗ 绑定自定义域名失败:', lastErr.slice(0, 500)); process.exit(1) }

console.log('\n' + (certConfig ? '访问地址: https://' + CFG.domain : '访问地址: http://' + CFG.domain + '（签完证书后重跑本脚本即升级为 HTTPS）'))
