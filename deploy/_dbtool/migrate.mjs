// 临时迁移脚本：给 wb_events 补一个 date 列（YYYY-MM-DD），并把已有行按演示锚点月补齐。
import { readFileSync } from 'node:fs'
import pg from 'pg'

const envFile = new URL('../.env.local', import.meta.url)
const env = {}
for (const l of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const s = l.trim()
  if (!s || s.startsWith('#') || !s.includes('=')) continue
  const i = s.indexOf('=')
  env[s.slice(0, i).trim()] = s.slice(i + 1).trim()
}
const ref = env.SUPABASE_URL.replace('https://', '').replace('.supabase.co', '')
const pw = env.SUPABASE_DB_PASSWORD
if (!pw) { console.log('没有 SUPABASE_DB_PASSWORD，干不了'); process.exit(1) }

const candidates = [
  { host: `db.${ref}.supabase.co`, port: 5432, user: 'postgres', label: '直连 db.<ref>' },
  { host: 'aws-0-ap-southeast-1.pooler.supabase.com', port: 6543, user: `postgres.${ref}`, label: '事务池 6543' },
  { host: 'aws-0-ap-southeast-1.pooler.supabase.com', port: 5432, user: `postgres.${ref}`, label: '会话池 5432' },
]

let client = null
for (const c of candidates) {
  const cli = new pg.Client({ host: c.host, port: c.port, user: c.user, password: pw, database: 'postgres', ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 12000 })
  try {
    await cli.connect()
    console.log('连上了：' + c.label + ' (' + c.host + ':' + c.port + ')')
    client = cli
    break
  } catch (e) {
    console.log('连不上 ' + c.label + '：' + e.message.split('\n')[0])
    try { await cli.end() } catch {}
  }
}
if (!client) { console.log('三种连法都不行，先不动数据库'); process.exit(1) }

const run = async (label, sql) => {
  const r = await client.query(sql)
  console.log(label + ' → ' + JSON.stringify(r.rowCount ?? r.rows ?? 'ok'))
}

await run('查现有列', "SELECT column_name FROM information_schema.columns WHERE table_name='wb_events' ORDER BY ordinal_position")
await run('加 date 列', 'ALTER TABLE wb_events ADD COLUMN IF NOT EXISTS date TEXT')
await run('回填 2026-08', "UPDATE wb_events SET date = '2026-08-' || lpad(day::text,2,'0') WHERE date IS NULL AND day IS NOT NULL")
await run('按月统计', "SELECT coalesce(date,'(空)') AS d, count(*) FROM wb_events GROUP BY 1 ORDER BY 1")

await client.end()
console.log('迁移完成')
