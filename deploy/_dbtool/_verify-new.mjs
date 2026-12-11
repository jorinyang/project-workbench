import { readFileSync } from 'node:fs'
import pg from 'pg'
const env = {}
for (const l of readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split(/\r?\n/)) {
  const s = l.trim(); if (!s || s.startsWith('#') || !s.includes('=')) continue
  const i = s.indexOf('='); env[s.slice(0, i).trim()] = s.slice(i + 1).trim()
}
const ref = env.SUPABASE_URL.replace('https://', '').replace('.supabase.co', '')
const c = new pg.Client({ host: 'aws-0-ap-southeast-1.pooler.supabase.com', port: 6543, user: 'postgres.' + ref, password: env.SUPABASE_DB_PASSWORD, database: 'postgres', ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 12000 })
await c.connect()
for (const t of ['wb_versions', 'wb_approvals', 'wb_task_comments', 'wb_milestones', 'wb_mcp_tokens']) {
  const r = await c.query('SELECT count(*)::int AS n FROM ' + t)
  console.log(t + '：' + r.rows[0].n + ' 行')
}
const v = await c.query('SELECT entity_table, action, actor_id, source, created_at FROM wb_versions ORDER BY created_at DESC LIMIT 5')
console.log('最近 5 版：')
for (const x of v.rows) console.log('  ' + x.entity_table + ' ' + x.action + ' by ' + x.actor_id + ' via ' + x.source + ' @ ' + String(x.created_at).slice(0, 19))
const tk = await c.query("SELECT id, name, role, active, (token_enc IS NOT NULL AND token_enc <> '') AS has_enc FROM wb_mcp_tokens")
console.log('Token：')
for (const x of tk.rows) console.log('  ' + x.id + ' ' + x.role + ' active=' + x.active + ' 明文可取回=' + x.has_enc)
const fin = await c.query('SELECT name FROM wb_users WHERE is_finance')
console.log('财务身份：' + fin.rows.map(r => r.name).join('、'))
await c.end()
