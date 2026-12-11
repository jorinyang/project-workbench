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
const run = async (label, sql) => { const r = await c.query(sql); console.log(label + ' → ' + (r.rowCount != null ? r.rowCount : 'ok')) }
await run('账号加提醒开关', "ALTER TABLE wb_users ADD COLUMN IF NOT EXISTS notif_prefs TEXT DEFAULT ''")
await run('账号加站会摘要标记', "ALTER TABLE wb_users ADD COLUMN IF NOT EXISTS last_standup TEXT DEFAULT ''")
await c.end()
console.log('完成')
