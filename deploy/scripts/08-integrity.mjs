// 完整性核对：OSS 上的静态资源、函数内置副本、本地源文件三者是否一致
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { CFG, SRC, BUILD } from '../lib/config.mjs'

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16)
const files = ['index.html', 'app.js', 'mock.js']
let bad = 0

console.log('文件             本地源             OSS 对象           函数内置')
for (const f of files) {
  const local = fs.readFileSync(path.join(SRC, 'public', f))
  const ossRes = await fetch(`https://${CFG.ossBucket}.${CFG.ossEndpoint}/${CFG.ossPrefix}/${f}`)
  const oss = Buffer.from(await ossRes.arrayBuffer())
  const bundlePath = path.join(BUILD, 'fc-bundle', 'public', f)
  const bundle = fs.existsSync(bundlePath) ? fs.readFileSync(bundlePath) : null
  const ok = oss.equals(local) && (!bundle || bundle.equals(local))
  if (!ok) bad++
  console.log(
    f.padEnd(16),
    (sha(local) + ' ' + local.length + 'B').padEnd(24),
    (sha(oss) + ' ' + oss.length + 'B').padEnd(24),
    bundle ? sha(bundle) : '(未打包)',
    ok ? '✓' : '✗ 不一致'
  )
}
console.log(bad ? `\n✗ ${bad} 个文件不一致` : '\n✓ 三处副本完全一致')
process.exit(bad ? 1 : 0)
