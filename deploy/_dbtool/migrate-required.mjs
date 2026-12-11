// 迁移脚本：补「创建时必填」需要的字段。
//   任务 wb_tasks   ：cc 抄送人
//   日程 wb_events  ：location 地点 / attendees 参与人
//   项目 wb_projects：start_date 周期起点 / owner_id 项目负责人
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
console.log('连上了')
const run = async (label, sql) => {
  const r = await c.query(sql)
  console.log(label + ' → ' + (r.rowCount != null ? r.rowCount : JSON.stringify(r.rows)))
}
for (const [t, col] of [['wb_tasks', 'cc TEXT'], ['wb_events', 'location TEXT'], ['wb_events', 'attendees TEXT'], ['wb_projects', 'start_date TEXT'], ['wb_projects', 'owner_id TEXT']]) {
  await run('加 ' + t + '.' + col.split(' ')[0], 'ALTER TABLE ' + t + ' ADD COLUMN IF NOT EXISTS ' + col)
}
await run('项目周期起点先填截止前 30 天', "UPDATE wb_projects SET start_date = (deadline::date - 30)::text WHERE start_date IS NULL AND deadline ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'")
await c.end()
console.log('完成')
