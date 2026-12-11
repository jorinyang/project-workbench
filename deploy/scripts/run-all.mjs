// 一键部署 / 更新：按顺序跑完全部步骤（幂等，可重复执行）
// 用法：
//   node scripts/run-all.mjs              全部（含证书签发与域名绑定）
//   node scripts/run-all.mjs --no-domain  只更新函数与静态资源，不动域名/证书
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import url from 'node:url'

const HERE = path.dirname(url.fileURLToPath(import.meta.url))
const skipDomain = process.argv.includes('--no-domain')

const steps = [
  ['02-upload-static.mjs', '上传前端静态资源到 OSS'],
  ['03-deploy-fc.mjs', '打包并部署函数计算'],
]
if (!skipDomain) {
  // 顺序不能颠倒：函数计算要求域名先 CNAME 到接入点才允许绑定，
  // 而 HTTP-01 签证书又要求域名已经能被函数响应 —— 所以 05 要跑两次：
  //   第一次：写解析 + 以纯 HTTP 模式绑定域名（让域名先通）
  //   第二次：签完证书后升级为 HTTPS
  steps.push(['05-bind-domain.mjs', '配置 DNS 解析并绑定域名（首次为 HTTP 模式）'])
  steps.push(['04-cert.mjs', '签发 / 续期证书（Let\'s Encrypt）'])
  steps.push(['05-bind-domain.mjs', '把自定义域名升级为 HTTPS'])
  steps.push(['06-verify.mjs', '端到端验证'])
  steps.push(['07-verify-mcp.mjs', 'MCP 35 工具自检'])
}

let failed = null
for (const [file, label] of steps) {
  console.log('\n' + '='.repeat(66))
  console.log('▶ ' + label + '  (' + file + ')')
  console.log('='.repeat(66))
  try {
    execFileSync(process.execPath, ['--dns-result-order=ipv4first', path.join(HERE, file)], { stdio: 'inherit' })
  } catch (e) {
    failed = file
    console.error('\n✗ 步骤失败：' + file)
    break
  }
}
if (failed) { console.error('\n部署中断于 ' + failed + '，修复后可直接重跑本脚本（幂等）'); process.exit(1) }
console.log('\n✓ 全部步骤完成')
