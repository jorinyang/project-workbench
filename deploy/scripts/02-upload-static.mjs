// 02 · 把前端静态资源上传到 OSS（对象级 public-read，函数端无需密钥即可读取）
import { oss } from '../_lib/aliyun.mjs'
import { CFG, SRC } from '../lib/config.mjs'
import fs from 'node:fs'
import path from 'node:path'

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8', '.map': 'application/json; charset=utf-8',
}

function walk(dir, base = dir) {
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const fp = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...walk(fp, base))
    else out.push({ abs: fp, rel: path.relative(base, fp).split(path.sep).join('/') })
  }
  return out
}

const publicDir = path.join(SRC, 'public')
const files = walk(publicDir)
console.log(`待上传 ${files.length} 个文件 → oss://${CFG.ossBucket}/${CFG.ossPrefix}/`)

const results = []
for (const f of files) {
  const key = `${CFG.ossPrefix}/${f.rel}`
  const body = fs.readFileSync(f.abs)
  const ext = path.extname(f.rel).toLowerCase()
  const r = await oss({
    method: 'PUT', bucket: CFG.ossBucket, endpoint: CFG.ossEndpoint, key,
    headers: {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'x-oss-object-acl': 'public-read',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
    },
    body,
  })
  results.push({ key, status: r.status, ok: r.ok, bytes: body.length })
  console.log(`${r.ok ? '✓' : '✗'} ${key}  ${body.length}B  ${r.ok ? '' : r.text.replace(/\s+/g, ' ').slice(0, 160)}`)
}

// 匿名校验一次（确认函数端无密钥也能读到）
const probeKey = `${CFG.ossPrefix}/index.html`
const anon = await fetch(`https://${CFG.ossBucket}.${CFG.ossEndpoint}/${probeKey}`)
const anonBody = await anon.text()
console.log(`\n匿名读取校验: ${probeKey} -> HTTP ${anon.status}, ${anonBody.length} 字节`)

const failed = results.filter(r => !r.ok)
console.log(failed.length ? `\n⚠ ${failed.length} 个文件上传失败` : `\n全部 ${results.length} 个文件上传成功`)
process.exit(failed.length ? 1 : 0)
