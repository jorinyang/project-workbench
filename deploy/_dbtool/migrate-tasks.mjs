// 迁移脚本：给 wb_tasks 补 due_date（YYYY-MM-DD），把「10月15日」这种文字解析成真日期。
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

await run('加 due_date 列', 'ALTER TABLE wb_tasks ADD COLUMN IF NOT EXISTS due_date TEXT')
await run('加 start_date 列', 'ALTER TABLE wb_tasks ADD COLUMN IF NOT EXISTS start_date TEXT')
await run('按「M月D日」解析回填', `
  UPDATE wb_tasks SET due_date =
    '2026-' || lpad((regexp_match(due, '([0-9]{1,2})月'))[1], 2, '0')
          || '-' || lpad((regexp_match(due, '月([0-9]{1,2})日'))[1], 2, '0')
  WHERE due_date IS NULL AND due ~ '[0-9]{1,2}月[0-9]{1,2}日'`)
await run('还没解析出来的', "SELECT id, due FROM wb_tasks WHERE due_date IS NULL")
await run('起始日补齐为截止前两天', "UPDATE wb_tasks SET start_date = (due_date::date - 2)::text WHERE start_date IS NULL AND due_date IS NOT NULL")
await run('加 detail 列', 'ALTER TABLE wb_tasks ADD COLUMN IF NOT EXISTS detail TEXT')
await run('按第一个冒号拆标题', `
  UPDATE wb_tasks SET
    detail = btrim(substring(title from '[:：][ ]*(.+)$')),
    title  = btrim(substring(title from '^([^:：]+)'))
  WHERE detail IS NULL AND title ~ '[:：]'`)
await run('拆完还没详情的（本来就没有冒号）', "SELECT id, title FROM wb_tasks WHERE detail IS NULL")
await run('旧「描述」字段并进详情', "UPDATE wb_tasks SET detail = btrim(dir) WHERE (detail IS NULL OR detail = '') AND dir IS NOT NULL AND btrim(dir) <> ''")
await run('按月统计', "SELECT coalesce(substr(due_date,1,7),'(空)') AS m, count(*) FROM wb_tasks GROUP BY 1 ORDER BY 1")

await c.end()
console.log('完成')
