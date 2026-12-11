// 临时脚本：看木兰新加的任务里，时间是怎么填的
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
const r = await c.query("SELECT id,title,detail,due_date,start_date FROM wb_tasks ORDER BY created_at DESC LIMIT 8")
console.log('=== 最近 8 条任务（标题 / 详情）===')
for (const x of r.rows) {
  console.log('  ' + x.id + '  [' + x.due_date + ' ~ ' + x.start_date + ']')
  console.log('      标题：' + x.title)
  console.log('      详情：' + (x.detail === null ? '(无)' : x.detail))
}
const d = await c.query('SELECT count(*) AS n, count(start_day) AS s, count(end_day) AS e FROM wb_tasks')
console.log('\n  任务总数 ' + d.rows[0].n + '，带 start_day 的 ' + d.rows[0].s + '，带 end_day 的 ' + d.rows[0].e)
const ev = await c.query("SELECT count(*) AS n, count(date) AS d FROM wb_events")
console.log('  日程总数 ' + ev.rows[0].n + '，带 date 的 ' + ev.rows[0].d)
await c.end()
