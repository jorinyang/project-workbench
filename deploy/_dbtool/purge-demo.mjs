// 清掉演示数据，只留真实业务加进来的。id 用明确清单，不靠模式匹配，避免误删。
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

const DEMO = {
  wb_messages: ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9', 'm10', 'm11', 'm12', 'm13', 'm14'],
  wb_settlements: ['s1', 's2', 's3', 's4', 's5'],
  wb_events: ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8', 'e9', 'e10', 'e11', 'e12', 'e13', 'e14', 'e15', 'e16', 'e17'],
  wb_tasks: ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10', 't11', 't12', 't13', 't14', 't15', 't16', 't17',
    'k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8', 'k9', 'k10'],
  wb_projects: ['p1', 'p2', 'p3', 'p4'],
  wb_clients: ['c1', 'c2', 'c3', 'c4'],
}
// 先删子表再删主表：任务挂在项目下、结算挂在客户/项目下
for (const t of ['wb_messages', 'wb_settlements', 'wb_events', 'wb_tasks', 'wb_projects', 'wb_clients']) {
  const ids = DEMO[t]
  const before = await c.query('SELECT count(*)::int AS n FROM ' + t)
  const r = await c.query('DELETE FROM ' + t + ' WHERE id = ANY($1)', [ids])
  console.log(t + '：删 ' + r.rowCount + ' 条（库里原本 ' + before.rows[0].n + ' 条）')
}
console.log('--- 删完剩下的 ---')
for (const t of ['wb_clients', 'wb_projects', 'wb_tasks', 'wb_events']) {
  const r = await c.query('SELECT id FROM ' + t + ' ORDER BY id')
  console.log(t + ' ' + r.rows.length + ' 条：' + r.rows.map(x => x.id).join(' '))
}
await c.end()
