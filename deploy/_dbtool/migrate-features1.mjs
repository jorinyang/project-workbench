// 第三步：给「任务评论」和「项目里程碑」建表。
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

await run('建任务评论表', `
CREATE TABLE IF NOT EXISTS wb_task_comments (
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL, user_id TEXT, body TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
)`)
await run('建项目里程碑表', `
CREATE TABLE IF NOT EXISTS wb_milestones (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL, date TEXT, title TEXT, note TEXT,
  done BOOLEAN DEFAULT false, created_at TIMESTAMPTZ DEFAULT now()
)`)
await run('评论加索引', 'CREATE INDEX IF NOT EXISTS ix_task_comments_task ON wb_task_comments (task_id)')
await run('里程碑加索引', 'CREATE INDEX IF NOT EXISTS ix_milestones_project ON wb_milestones (project_id)')
await c.end()
console.log('完成')
