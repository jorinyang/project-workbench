// 03 · 打包并部署阿里云函数计算（FC 3.0）
import { acs3 } from '../_lib/aliyun.mjs'
import { CFG, ENV, SRC, FC_SRC, BUILD } from '../lib/config.mjs'
import { makeZip } from '../lib/zip.mjs'
import fs from 'node:fs'
import path from 'node:path'

const HOST = CFG.fcEndpoint
const VER = '2023-03-30'
const H = (action) => ({ 'x-acs-action': action, 'x-acs-version': VER })

/* ------------------------------------------------ 1. 组装函数代码包 */
const bundleDir = path.join(BUILD, 'fc-bundle')
fs.rmSync(bundleDir, { recursive: true, force: true })
fs.mkdirSync(bundleDir, { recursive: true })

const copy = (from, to) => fs.cpSync(from, to, { recursive: true })
copy(path.join(FC_SRC, 'index.js'), path.join(bundleDir, 'index.js'))
copy(path.join(SRC, 'server.js'), path.join(bundleDir, 'server.js'))
copy(path.join(SRC, 'public'), path.join(bundleDir, 'public'))
fs.writeFileSync(path.join(bundleDir, 'package.json'), JSON.stringify({
  name: 'project-workbench-fc', version: '1.0.0', private: true, main: 'index.js',
}, null, 2))

const zipFiles = []
const collect = (dir, base = dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const fp = path.join(dir, e.name)
    if (e.isDirectory()) collect(fp, base)
    else zipFiles.push({ name: path.relative(base, fp).split(path.sep).join('/'), data: fs.readFileSync(fp) })
  }
}
collect(bundleDir)
const zip = makeZip(zipFiles)
const zipPath = path.join(BUILD, 'project-workbench-fc.zip')
fs.writeFileSync(zipPath, zip)
console.log(`✓ 代码包 ${zipFiles.length} 个文件，${(zip.length / 1024).toFixed(1)} KB → ${path.relative(process.cwd(), zipPath)}`)

/* ------------------------------------------------ 2. 函数配置 */
const environmentVariables = {
  NODE_ENV: 'production',
  SUPABASE_URL: ENV.SUPABASE_URL,
  SUPABASE_ANON_KEY: ENV.SUPABASE_SERVICE_KEY,
  SESSION_SECRET: ENV.SESSION_SECRET,
  DINGTALK_CLIENT_ID: ENV.DINGTALK_CLIENT_ID,
  DINGTALK_CLIENT_SECRET: ENV.DINGTALK_CLIENT_SECRET,
  STATIC_OSS_BUCKET: CFG.ossBucket,
  STATIC_OSS_ENDPOINT: CFG.ossEndpoint,
  STATIC_OSS_PREFIX: CFG.ossPrefix,
  STATIC_CACHE_TTL: '120',
  INTERNAL_PORT: '8081',
}

const fnBody = {
  functionName: CFG.fcFunction,
  description: '项目协同工作台（钉钉免登 + Supabase + MCP）',
  runtime: 'nodejs20',
  handler: 'index.handler',
  timeout: 60,
  memorySize: 512,
  cpu: 0.5,
  diskSize: 512,
  instanceConcurrency: 10,
  environmentVariables,
  code: { zipFile: zip.toString('base64') },
}

/* ------------------------------------------------ 3. 创建或更新 */
let exists = false
const get = await acs3('GET', HOST, `/2023-03-30/functions/${CFG.fcFunction}`, { headers: H('GetFunction') })
if (get.status === 200) exists = true
else if (get.status !== 404) console.log('· GetFunction ->', get.status, get.text.slice(0, 200))

if (!exists) {
  const r = await acs3('POST', HOST, '/2023-03-30/functions', { headers: H('CreateFunction'), body: fnBody })
  if (!r.ok) { console.error('✗ CreateFunction 失败:', r.status, r.text.slice(0, 600)); process.exit(1) }
  console.log(`✓ 已创建函数 ${CFG.fcFunction}（${r.json.runtime}）`)
} else {
  // FC 3.0 的 UpdateFunction 同时承载配置与代码更新（code.zipFile 一并提交）
  const cfg = { ...fnBody }
  delete cfg.functionName
  const u1 = await acs3('PUT', HOST, `/2023-03-30/functions/${CFG.fcFunction}`, { headers: H('UpdateFunction'), body: cfg })
  if (!u1.ok) { console.error('✗ UpdateFunction 失败:', u1.status, u1.text.slice(0, 600)); process.exit(1) }
  console.log(`✓ 已更新函数配置与代码 ${CFG.fcFunction}`)
}

/* ------------------------------------------------ 4. HTTP 触发器 */
const triggerConfig = JSON.stringify({
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'],
  authType: 'anonymous',
  disableURLInternet: false,
})
const trig = await acs3('GET', HOST, `/2023-03-30/functions/${CFG.fcFunction}/triggers/http`, { headers: H('GetTrigger') })
if (trig.status === 200) {
  const r = await acs3('PUT', HOST, `/2023-03-30/functions/${CFG.fcFunction}/triggers/http`, {
    headers: H('UpdateTrigger'), body: { triggerName: 'http', triggerType: 'http', triggerConfig },
  })
  console.log(r.ok ? '✓ 已更新 HTTP 触发器' : `✗ UpdateTrigger ${r.status} ${r.text.slice(0, 300)}`)
} else {
  const r = await acs3('POST', HOST, `/2023-03-30/functions/${CFG.fcFunction}/triggers`, {
    headers: H('CreateTrigger'), body: { triggerName: 'http', triggerType: 'http', triggerConfig },
  })
  console.log(r.ok ? '✓ 已创建 HTTP 触发器' : `✗ CreateTrigger ${r.status} ${r.text.slice(0, 300)}`)
}

/* ------------------------------------------------ 5. 打印访问地址 */
const full = await acs3('GET', HOST, `/2023-03-30/functions/${CFG.fcFunction}/triggers/http`, { headers: H('GetTrigger') })
const j = full.json || {}
console.log('\n触发器信息:', JSON.stringify({
  triggerName: j.triggerName, type: j.triggerType,
  httpUrl: j.httpUrl, urlInternet: j.urlInternet, urlIntranet: j.urlIntranet,
}, null, 2))
fs.writeFileSync(path.join(BUILD, 'trigger.json'), JSON.stringify(j, null, 2))
