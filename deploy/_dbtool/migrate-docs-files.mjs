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

// 项目文档：正文在钉钉在线文档里，这里只存链接和归档信息
await run('建项目文档表', `
CREATE TABLE IF NOT EXISTS wb_docs (
  id TEXT PRIMARY KEY, project_id TEXT, client_id TEXT,
  title TEXT, type TEXT, status TEXT, url TEXT, note TEXT,
  created_by TEXT, created_at TIMESTAMPTZ DEFAULT now()
)`)
// 任务附件：文件在钉钉知识库里，这里只存知识库文档链接
await run('建任务附件表', `
CREATE TABLE IF NOT EXISTS wb_task_files (
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL,
  title TEXT, url TEXT, created_by TEXT, created_at TIMESTAMPTZ DEFAULT now()
)`)
await run('文档加索引', 'CREATE INDEX IF NOT EXISTS ix_docs_project ON wb_docs (project_id)')
await run('附件加索引', 'CREATE INDEX IF NOT EXISTS ix_task_files_task ON wb_task_files (task_id)')
await c.end()
console.log('完成')
