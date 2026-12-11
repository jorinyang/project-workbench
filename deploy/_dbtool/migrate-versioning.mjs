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
const run = async (label, sql) => { const r = await c.query(sql); console.log(label + ' → ' + (r.rowCount != null ? r.rowCount : JSON.stringify(r.rows))) }

await run('建版本表', `
CREATE TABLE IF NOT EXISTS wb_versions (
  id TEXT PRIMARY KEY, entity_table TEXT NOT NULL, entity_id TEXT NOT NULL,
  action TEXT, actor_id TEXT, actor_role TEXT, source TEXT,
  fields TEXT, before_data TEXT, after_data TEXT,
  evolution TEXT, created_at TIMESTAMPTZ DEFAULT now()
)`)
await run('版本加索引', 'CREATE INDEX IF NOT EXISTS ix_versions_entity ON wb_versions (entity_table, entity_id, created_at DESC)')
await run('用户加财务身份', 'ALTER TABLE wb_users ADD COLUMN IF NOT EXISTS is_finance BOOLEAN DEFAULT false')

const names = await c.query('SELECT id, name FROM wb_users ORDER BY id')
console.log('现有用户：' + names.rows.map(r => r.id + '=' + r.name).join(' '))
const fin = names.rows.filter(r => r.name === '来金' || r.name === '夏花')
for (const r of fin) await run('设为财务：' + r.name, "UPDATE wb_users SET is_finance = true WHERE id = '" + r.id + "'")
console.log('财务身份：' + (fin.length ? fin.map(r => r.name).join('、') : '没找到'))
await c.end()
console.log('完成')
