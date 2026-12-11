// 04 · 为 wb.example.com 签发证书（Let's Encrypt）
//   默认自动选择验证方式：域名已 CNAME 到函数计算时走 HTTP-01（无需 DNS 写权限），
//   否则走 DNS-01（自动写阿里云解析）。
//   强制指定：--http01 / --dns01
// 输出：build/cert/{fullchain.pem, privkey.pem, csr.der, acme-account.pem}
import crypto from 'node:crypto'
import dns from 'node:dns/promises'
import dnsp from 'node:dns/promises'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { rpc, oss } from '../_lib/aliyun.mjs'
import { CFG, BUILD } from '../lib/config.mjs'

const CERT_DIR = path.join(BUILD, 'cert')
fs.mkdirSync(CERT_DIR, { recursive: true })
const CERT_DOMAIN = CFG.domain
const ZONE = 'example.com'
const RR = '_acme-challenge.' + CERT_DOMAIN.slice(0, -(ZONE.length + 1))

const b64u = (b) => Buffer.from(b).toString('base64url')

/* ------------------------------------------------ 1. 生成密钥与 CSR（借助 Python cryptography） */
const privPath = path.join(CERT_DIR, 'privkey.pem')
const csrDerPath = path.join(CERT_DIR, 'csr.der')
if (!fs.existsSync(privPath) || !fs.existsSync(csrDerPath)) {
  // 注意：函数计算的自定义域名只接受 RSA 私钥（EC 私钥会报 "'private key' has to be in PEM format"），
  // 且要求 PKCS#1（TraditionalOpenSSL）格式，所以这里用 RSA 2048。
  const py = [
    'from cryptography.hazmat.primitives.asymmetric import rsa',
    'from cryptography.hazmat.primitives import hashes, serialization',
    'from cryptography import x509',
    'key = rsa.generate_private_key(public_exponent=65537, key_size=2048)',
    'csr = (x509.CertificateSigningRequestBuilder()',
    '       .subject_name(x509.Name([x509.NameAttribute(x509.oid.NameOID.COMMON_NAME, "' + CERT_DOMAIN + '")]))',
    '       .add_extension(x509.SubjectAlternativeName([x509.DNSName("' + CERT_DOMAIN + '")]), critical=False)',
    '       .sign(key, hashes.SHA256()))',
    'open(r"' + privPath + '","wb").write(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL, serialization.NoEncryption()))',
    'open(r"' + csrDerPath + '","wb").write(csr.public_bytes(serialization.Encoding.DER))',
    'print("ok")',
  ].join('\n')
  execFileSync('python', ['-c', py], { stdio: ['ignore', 'pipe', 'inherit'] })
  console.log('✓ 生成 RSA 私钥与 CSR')
} else console.log('· 复用已有私钥与 CSR')

const csrDer = fs.readFileSync(csrDerPath)

/* ------------------------------------------------ 2. ACME 客户端 */
const acctPath = path.join(CERT_DIR, 'acme-account.pem')
if (!fs.existsSync(acctPath)) {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
  fs.writeFileSync(acctPath, privateKey.export({ type: 'pkcs8', format: 'pem' }))
}
const acctKey = crypto.createPrivateKey(fs.readFileSync(acctPath))
const jwk = acctKey.export({ format: 'jwk' })
const publicJwk = { crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y }
const thumbprint = b64u(crypto.createHash('sha256')
  .update(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y })).digest())

const DIRECTORY = 'https://acme-v02.api.letsencrypt.org/directory'

// Let's Encrypt 从国内访问偶发连接超时，统一加重试
async function F(url, opts = {}, tries = 6) {
  let last
  for (let i = 0; i < tries; i++) {
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 25000)
    try {
      return await fetch(url, { ...opts, signal: ctl.signal })
    } catch (e) {
      last = e
      if (i < tries - 1) {
        console.log('· 网络重试 ' + (i + 1) + '/' + (tries - 1) + ' (' + ((e.cause && e.cause.code) || e.name) + ')')
        await new Promise(r => setTimeout(r, 2000 * (i + 1)))
      }
    } finally {
      clearTimeout(timer)
    }
  }
  throw last
}

const dir = await (await F(DIRECTORY)).json()
let nonce = (await F(dir.newNonce, { method: 'HEAD' })).headers.get('replay-nonce')

async function jws(url, payload, kid) {
  const prot = { alg: 'ES256', nonce, url, ...(kid ? { kid } : { jwk: publicJwk }) }
  const p64 = b64u(JSON.stringify(prot))
  const pl64 = payload === null ? '' : b64u(JSON.stringify(payload))
  const sig = crypto.sign('sha256', Buffer.from(p64 + '.' + pl64), { key: acctKey, dsaEncoding: 'ieee-p1363' })
  const res = await F(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/jose+json' },
    body: JSON.stringify({ protected: p64, payload: pl64, signature: b64u(sig) }),
  })
  nonce = res.headers.get('replay-nonce') || nonce
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch (e) { /* 非 JSON 响应 */ }
  if (!res.ok) throw new Error('ACME ' + url + ' -> ' + res.status + ' ' + text.slice(0, 400))
  return { json, headers: res.headers }
}

const acct = await jws(dir.newAccount, { termsOfServiceAgreed: true, contact: [] })
const KID = acct.headers.get('location')
console.log('✓ ACME 账号就绪', KID)

/* ------------------------------------------------ 3. 下单 */
const orderRes = await jws(dir.newOrder, { identifiers: [{ type: 'dns', value: CERT_DOMAIN }] }, KID)
const order = orderRes.json
const ORDER_URL = orderRes.headers.get('location')
console.log('✓ 订单已创建，待验证域名:', order.identifiers.map(i => i.value).join(', '))

/* ------------------------------------------------ 4. 选择验证方式并布置挑战 */
const authz = (await jws(order.authorizations[0], null, KID)).json
const chalDns = authz.challenges.find(c => c.type === 'dns-01')
const chalHttp = authz.challenges.find(c => c.type === 'http-01')

// 两种模式：
//   dns-01  —— 往阿里云云解析写 TXT 记录（需要 DNS 写权限）
//   http-01 —— 把校验文件传到 OSS，函数会通过静态代理在
//              http://<域名>/.well-known/acme-challenge/<token> 上返回它
//              （只要求 CNAME 已生效，完全不需要 DNS 写权限，续期也能全自动）
const force = process.argv.includes('--http01') ? 'http01' : process.argv.includes('--dns01') ? 'dns01' : null
let mode = force
if (!mode) {
  mode = 'dns01'
  try {
    const c = await dnsp.resolveCname(CERT_DOMAIN)
    if (c.some(v => v.startsWith(CFG.accountId + '.'))) mode = 'http01'
  } catch (e) { /* 域名还没解析，只能用 dns-01 */ }
}
console.log('→ 验证方式:', mode === 'http01' ? 'HTTP-01（走 OSS + 函数代理，无需 DNS 写权限）' : 'DNS-01（写云解析 TXT 记录）')

let cleanup = async () => {}
if (mode === 'http01') {
  if (!chalHttp) throw new Error('ACME 未提供 http-01 挑战')
  const chal = chalHttp
  const keyAuth = chal.token + '.' + thumbprint
  const ossKey = `${CFG.ossPrefix}/.well-known/acme-challenge/${chal.token}`
  const put = await oss({
    method: 'PUT', bucket: CFG.ossBucket, endpoint: CFG.ossEndpoint, key: ossKey,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'x-oss-object-acl': 'public-read', 'Cache-Control': 'no-store' },
    body: keyAuth,
  })
  if (!put.ok) throw new Error('上传校验文件失败: ' + put.text.slice(0, 250))
  console.log('✓ 校验文件已上传 OSS:', ossKey)
  cleanup = async () => { try { await oss({ method: 'DELETE', bucket: CFG.ossBucket, endpoint: CFG.ossEndpoint, key: ossKey }) } catch (e) {} }

  // 先确认 LE 能取到（走正式域名，走的就是函数 + OSS 这条链路）
  const probeUrl = `http://${CERT_DOMAIN}/.well-known/acme-challenge/${chal.token}`
  let ok = false
  for (let i = 0; i < 20; i++) {
    try {
      const r = await fetch(probeUrl + '?t=' + Date.now())
      const t = (await r.text()).trim()
      if (r.status === 200 && t === keyAuth) { ok = true; break }
      if (i % 4 === 3) console.log('  · 等待函数代理生效，当前 HTTP ' + r.status)
    } catch (e) { if (i % 4 === 3) console.log('  · 等待域名可访问:', e.message) }
    await new Promise(r => setTimeout(r, 5000))
  }
  if (!ok) console.log('⚠ 自检未通过（可能 CNAME 还没生效），仍提交给 Let\'s Encrypt 试一次')

  await jws(chal.url, {}, KID)
  let st = { status: 'pending' }
  for (let i = 0; i < 40; i++) {
    st = (await jws(order.authorizations[0], null, KID)).json
    if (st.status === 'valid') break
    if (st.status === 'invalid') {
      const err = (st.challenges.find(c => c.type === 'http-01') || {}).error
      throw new Error('HTTP-01 域名验证失败: ' + JSON.stringify(err))
    }
    await new Promise(r => setTimeout(r, 3000))
  }
  console.log(st.status === 'valid' ? '✓ 域名验证通过' : '⚠ 验证超时，当前状态 ' + st.status)
  await cleanup()

} else {
  if (!chalDns) throw new Error('未找到 dns-01 挑战')
  const chal = chalDns
  const keyAuth = chal.token + '.' + thumbprint
  const txtValue = b64u(crypto.createHash('sha256').update(keyAuth).digest())
  console.log('→ TXT 记录', RR + '.' + ZONE, '=', txtValue.slice(0, 24) + '...')

  const add = await rpc('alidns.aliyuncs.com', 'AddDomainRecord', '2015-01-09', {
    DomainName: ZONE, RR, Type: 'TXT', Value: txtValue, TTL: 60,
  })
  if (!add.ok) {
    console.error('\n✗ 写 DNS 记录失败: ' + add.text.slice(0, 300))
    console.error('  如果报 "risk of leakage of this AccessKey"，说明 AccessKey 被安全管控：')
    console.error('  ① 换一把有 AliyunDNSFullAccess 的 AK 填进 deploy/.env.local 的 ALIYUN_AK/ALIYUN_SK，或')
    console.error('  ② 手工加好 CNAME 后改用：node scripts/04-cert.mjs --http01')
    throw new Error('DNS 写权限不可用')
  }
  const recordId = add.json.RecordId
  console.log('✓ DNS 记录已写入', recordId)
  cleanup = async () => { try { await rpc('alidns.aliyuncs.com', 'DeleteDomainRecord', '2015-01-09', { RecordId: recordId }) } catch (e) {} }

  const resolver = new dns.Resolver()
  resolver.setServers(['1.1.1.1', '8.8.8.8'])
  let propagated = false
  for (let i = 0; i < 40; i++) {
    try {
      const recs = await resolver.resolveTxt(RR + '.' + ZONE)
      if (recs.flat().includes(txtValue)) { propagated = true; break }
    } catch (e) { /* 尚未生效 */ }
    await new Promise(r => setTimeout(r, 5000))
  }
  console.log(propagated ? '✓ 公网解析已生效' : '⚠ 公网解析暂未确认，继续提交（LE 自行解析）')

  await jws(chal.url, {}, KID)
  let st = { status: 'pending' }
  for (let i = 0; i < 60; i++) {
    st = (await jws(order.authorizations[0], null, KID)).json
    if (st.status === 'valid') break
    if (st.status === 'invalid') {
      const err = (st.challenges.find(c => c.type === 'dns-01') || {}).error
      throw new Error('DNS-01 域名验证失败: ' + JSON.stringify(err))
    }
    await new Promise(r => setTimeout(r, 3000))
  }
  console.log(st.status === 'valid' ? '✓ 域名验证通过' : '⚠ 验证超时，当前状态 ' + st.status)
  await cleanup()
}

/* ------------------------------------------------ 6. 签发并下载 */
await jws(order.finalize, { csr: b64u(csrDer) }, KID)
let ord = { status: 'processing' }
for (let i = 0; i < 40; i++) {
  await new Promise(r => setTimeout(r, 3000))
  ord = (await jws(ORDER_URL, null, KID)).json
  if (ord.status === 'valid' || ord.status === 'invalid') break
}
if (ord.status !== 'valid') throw new Error('签发未完成，订单状态: ' + ord.status + ' ' + JSON.stringify(ord.error || {}))
if (!ord.certificate) throw new Error('未拿到证书下载地址')

const pem = await (await F(ord.certificate)).text()
fs.writeFileSync(path.join(CERT_DIR, 'fullchain.pem'), pem)
console.log('✓ 证书已保存 build/cert/fullchain.pem')

/* ------------------------------------------------ 7. 自检 */
const leaf = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/)[0]
const x = new crypto.X509Certificate(leaf)
console.log('\n证书信息:')
console.log('  主体     :', x.subject.replace(/\n/g, ', '))
console.log('  覆盖域名 :', x.subjectAltName)
console.log('  有效期至 :', x.validTo)
console.log('  签发者   :', x.issuer.replace(/\n/g, ', '))
