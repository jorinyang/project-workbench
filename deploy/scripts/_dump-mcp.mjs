// 导出 MCP 工具清单与 Token 现状，作为文档的权威来源
import fs from 'node:fs'
import { ENV, CFG } from '../lib/config.mjs'

const BASE = CFG.publicOrigin
const b64u = (b) => Buffer.from(b).toString('base64url')
const crypto = await import('node:crypto')
const sign = (p) => { const b = b64u(JSON.stringify(p)); return b + '.' + b64u(crypto.createHmac('sha256', ENV.SESSION_SECRET).update(b).digest()) }
const adminCookie = 'wb_session=' + encodeURIComponent(sign({ uid: 'u1', account: 'yueye', name: '月夜', role: 'admin', title: '技术负责人', img: 1, exp: Date.now() + 3600e3 }))

const token = ENV.WB_MCP_ADMIN
const rpc = async (method, params) => {
  const r = await fetch(BASE + '/mcp', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }),
  })
  return r.json()
}

const init = await rpc('initialize', {})
const list = await rpc('tools/list', {})
fs.writeFileSync('build/mcp-tools.json', JSON.stringify(list.result, null, 2))
console.log('initialize:', JSON.stringify(init.result))
console.log('工具数:', list.result.tools.length)
console.log('字段示例:', JSON.stringify(list.result.tools[0], null, 2))

// Token 现状
const tr = await fetch(BASE + '/api/mcp/tokens', { headers: { Cookie: adminCookie } })
const tj = await tr.json()
console.log('\n当前 MCP Token：')
;(tj.data || []).forEach(t => console.log(' ', t.id, '|', t.name, '|', t.role, '| 绑定:', t.owner_id || '(无)', t.owner_name || '', '| 范围:', JSON.stringify(t.scopes), '| 启用:', t.active, '| 最近使用:', t.last_used_at || '从未'))

// 权限目录
const pc = await fetch(BASE + '/api/perm-catalog', { headers: { Cookie: adminCookie } })
const pcj = await pc.json()
fs.writeFileSync('build/perm-catalog.json', JSON.stringify(pcj.data, null, 2))
console.log('\n权限目录已存 build/perm-catalog.json')
