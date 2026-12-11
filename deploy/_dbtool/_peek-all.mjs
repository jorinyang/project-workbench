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
for (const [t, label] of [['wb_clients', '客户'], ['wb_projects', '项目'], ['wb_tasks', '任务'], ['wb_events', '日程'], ['wb_settlements', '结算'], ['wb_messages', '消息'], ['wb_tracking', '埋点']]) {
  const r = await c.query('SELECT id FROM ' + t + ' ORDER BY id')
  const demo = r.rows.filter(x => /^[a-z][0-9]+$/.test(x.id)).map(x => x.id)
  const real = r.rows.filter(x => !/^[a-z][0-9]+$/.test(x.id)).map(x => x.id)
  console.log(t + '（' + label + '）共 ' + r.rows.length)
  console.log('   疑似 demo ' + demo.length + ' : ' + demo.slice(0, 40).join(' '))
  console.log('   疑似真实 ' + real.length + ' : ' + real.slice(0, 20).join(' '))
}
const n = await c.query("SELECT id,name FROM wb_users ORDER BY id")
console.log('用户：' + n.rows.map(x => x.id + '=' + x.name).join(' '))
await c.end()
