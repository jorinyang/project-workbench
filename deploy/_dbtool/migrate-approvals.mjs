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
const r = await c.query(`
CREATE TABLE IF NOT EXISTS wb_approvals (
  id TEXT PRIMARY KEY, entity_table TEXT NOT NULL, entity_id TEXT NOT NULL,
  action TEXT, fields TEXT, proposed_data TEXT, before_data TEXT,
  requester_id TEXT, requester_name TEXT, requester_role TEXT,
  blocked_by TEXT, status TEXT DEFAULT 'pending',
  reviewer_id TEXT, review_note TEXT, reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now()
)`)
console.log('建审批表 → ' + r.rowCount)
await c.query("CREATE INDEX IF NOT EXISTS ix_approvals_status ON wb_approvals (status, created_at DESC)")
console.log('加索引 → ok')
await c.end()
console.log('完成')
