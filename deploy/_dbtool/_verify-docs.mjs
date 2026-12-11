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
for (const t of ['wb_docs', 'wb_task_files', 'wb_versions']) {
  const r = await c.query('SELECT count(*)::int AS n FROM ' + t)
  console.log(t + '：' + r.rows[0].n + ' 行')
}
const v = await c.query("SELECT entity_table, entity_id, action, actor_id, fields, evolution FROM wb_versions WHERE evolution IS NOT NULL AND evolution <> '' ORDER BY id DESC LIMIT 4")
console.log('带事件演进判断的版本：' + (v.rows.length ? '' : '（暂无）'))
for (const x of v.rows) console.log('  ' + x.entity_table + '/' + x.entity_id + ' ' + x.action + ' by ' + x.actor_id + ' 改了[' + x.fields + '] 演进:' + x.evolution)
await c.end()
