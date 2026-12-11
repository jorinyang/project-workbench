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

// 任务要分发起人和执行人：发起人≠执行人才算协作
await run('任务加发起人列', "ALTER TABLE wb_tasks ADD COLUMN IF NOT EXISTS creator_id TEXT DEFAULT ''")

// 子任务
await run('建子任务表', `
CREATE TABLE IF NOT EXISTS wb_subtasks (
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL,
  title TEXT NOT NULL, done BOOLEAN DEFAULT false,
  owner_id TEXT, due_date TEXT,
  created_by TEXT, created_at TIMESTAMPTZ DEFAULT now()
)`)
await run('子任务加索引', 'CREATE INDEX IF NOT EXISTS ix_subtasks_task ON wb_subtasks (task_id)')
await c.end()
console.log('完成')
