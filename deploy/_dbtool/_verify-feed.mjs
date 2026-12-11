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
const n = await c.query('SELECT count(*)::int AS n FROM wb_tracking WHERE user_id IS NOT NULL')
console.log('操作流水（动态流来源）：' + n.rows[0].n + ' 条带头像账号的')
const r = await c.query('SELECT user_id, event, detail, created_at FROM wb_tracking WHERE user_id IS NOT NULL ORDER BY id DESC LIMIT 5')
for (const x of r.rows) console.log('  ' + x.user_id + ' · ' + x.event + ' · ' + String(x.detail || '').slice(0, 24) + ' · ' + String(x.created_at).slice(0, 16))
const t = await c.query('SELECT count(*)::int AS n FROM wb_tasks')
const open = await c.query('SELECT count(*)::int AS n FROM wb_tasks WHERE NOT done')
console.log('任务：共 ' + t.rows[0].n + ' 项，未完成 ' + open.rows[0].n + ' 项')
const f = await c.query('SELECT count(*)::int AS n FROM wb_task_files')
const cm = await c.query('SELECT count(*)::int AS n FROM wb_task_comments')
console.log('任务附件链接 ' + f.rows[0].n + ' 条，任务评论 ' + cm.rows[0].n + ' 条')
const mine = await c.query("SELECT title, due, overdue FROM wb_tasks WHERE owner_id='u1' AND NOT done ORDER BY overdue DESC LIMIT 5")
console.log('u1 未完成任务（站内提醒来源）：' + mine.rows.length + ' 项起')
for (const x of mine.rows) console.log('  ' + (x.overdue ? '[逾期] ' : '[待办] ') + x.title + ' · 截止 ' + String(x.due || '—'))
const wk = await c.query("SELECT count(*)::int AS n FROM wb_tasks WHERE due_date IS NOT NULL AND due_date <> ''")
console.log('带截止日期、可归到周的任务：' + wk.rows[0].n + ' 项')
await c.end()
