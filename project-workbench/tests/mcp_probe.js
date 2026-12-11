// mcp_probe.js —— 逐一验证 35 个 MCP 工具 + 权限矩阵 + 审计/回滚，自动清理临时数据
const { execFileSync } = require('child_process');
const BASE = process.env.WB_BASE || 'http://localhost:8081';
const B = BASE.replace(/\/$/, '') + '/mcp';
const A = process.env.WB_MCP_ADMIN || '';   // admin 端 MCP Token 明文
const M = process.env.WB_MCP_MEMBER || '';  // member 端 MCP Token 明文
let pass = 0, fail = 0; const results = [];
const rec = (tool, who, expect, got, note) => { const ok = got === expect; if (ok) pass++; else fail++; results.push({ tool, who, expect, got, ok, note: note || '' }); };

function call(tool, args, token) {
  const fs = require('fs');
  fs.writeFileSync('pb_body.json', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args || {} } }), 'utf8');
  const args2 = ['-s', '-o', 'pb.tmp', '-w', '%{http_code}', '-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'Authorization: Bearer ' + token, '-d', '@pb_body.json', B];
  let code; try { code = execFileSync('curl', args2, { encoding: 'utf8' }).trim(); } catch (e) { code = String(e.stdout || '').trim(); }
  let body = ''; try { body = fs.readFileSync('pb.tmp', 'utf8'); } catch (e) {}
  let j = {}; try { j = JSON.parse(body); } catch (e) {}
  const data = j.result && j.result.structuredContent;
  return { code, ok: !!(j.result && data && (data.ok !== false)), data: data && data.data !== undefined ? data.data : data, error: j.error || (data && data.error) };
}

(async () => {
  const fs = require('fs');
  // ---- 协议握手 ----
  const initBody = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  const initRaw = execFileSync('curl', ['-s', '-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'Authorization: Bearer ' + A, '-d', initBody, B], { encoding: 'utf8' });
  const init = JSON.parse(initRaw);
  console.log('initialize →', init.result ? ('protocolVersion=' + init.result.protocolVersion + ' server=' + init.result.serverInfo.name) : 'FAIL');

  const listRaw = execFileSync('curl', ['-s', '-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'Authorization: Bearer ' + A, '-d', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }), B], { encoding: 'utf8' });
  const tools = (JSON.parse(listRaw).result || {}).tools || [];
  console.log('tools/list →', tools.length, '个工具');
  console.log('工具清单:', tools.map(t => t.name).join(', '));

  const created = { wb_clients: [], wb_projects: [], wb_tasks: [], wb_settlements: [] };

  // ===== 客户 client.* =====
  let r = call('client.list', {}, A); rec('client.list', 'admin', true, r.code === '200' && Array.isArray(r.data));
  const firstClient = (r.data && r.data[0] && r.data[0].id) || '';
  r = call('client.get', { id: firstClient }, A); rec('client.get', 'admin', true, r.code === '200' && r.data && r.data.id === firstClient);
  r = call('client.create', { fields: { name: 'MCPProbe_客户', contact: 'MCPProbe_对接人', level: 'C', status: '潜在', owner_id: 'u1', industry: 'probe' } }, A);
  const cid = r.data && r.data.id; created.wb_clients.push(cid); rec('client.create', 'admin', true, r.code === '200' && !!cid, cid);
  r = call('client.update', { id: cid, fields: { status: '签约', note: 'probe-updated' } }, A); rec('client.update', 'admin', true, r.code === '200' && r.data.status === '签约');
  r = call('client.delete', { id: cid }, M); rec('client.delete', 'member', '403', r.code);
  // batch
  r = call('client.batch_create', { items: [{ name: 'MCPProbe_B1', contact: 'MCPProbe_对接人', level: 'B', status: '潜在', owner_id: 'u1' }, { name: 'MCPProbe_B2', contact: 'MCPProbe_对接人', level: 'C', status: '潜在', owner_id: 'u4' }] }, A);
  const bcIds = (r.data && r.data.rows || []).map(x => x.id); created.wb_clients.push(...bcIds); rec('client.batch_create', 'admin', true, r.code === '200' && r.data.count === 2);
  r = call('client.batch_update', { items: bcIds.map(id => ({ id, status: '签约' })) }, A); rec('client.batch_update', 'admin', true, r.code === '200' && r.data.count === 2);
  r = call('client.batch_delete', { ids: bcIds }, M); rec('client.batch_delete', 'member', '403', r.code);

  // ===== 结算 settlement.* =====
  r = call('settlement.list', { client_id: 'c1' }, A); rec('settlement.list', 'admin', true, r.code === '200' && Array.isArray(r.data));
  r = call('settlement.create', { fields: { client_id: 'c1', amount: 1000, received: 0, status: '待回款', due_date: '9月30日', invoice_no: 'PROBE-1' } }, A);
  const sid = r.data && r.data.id; created.wb_settlements.push(sid); rec('settlement.create', 'admin', true, r.code === '200' && !!sid, sid);
  r = call('settlement.update', { id: sid, fields: { received: 500, status: '部分回款' } }, A); rec('settlement.update', 'admin', true, r.code === '200' && Number(r.data.received) === 500);
  r = call('settlement.batch_create', { items: [{ client_id: 'c1', amount: 200, received: 0, status: '待回款' }] }, A);
  const sbIds = (r.data && r.data.rows || []).map(x => x.id); created.wb_settlements.push(...sbIds); rec('settlement.batch_create', 'admin', true, r.code === '200' && r.data.count === 1);
  r = call('settlement.delete', { id: sid }, M); rec('settlement.delete', 'member', '403', r.code);

  // ===== 项目 project.* =====
  r = call('project.list', {}, A); rec('project.list', 'admin', true, r.code === '200' && Array.isArray(r.data));
  const firstProject = (r.data && r.data[0] && r.data[0].id) || '';
  r = call('project.get', { id: firstProject }, A); rec('project.get', 'admin', true, r.code === '200' && r.data && r.data.id === firstProject);
  r = call('project.create', { fields: { name: 'MCPProbe_项目', code: 'PRB', client_id: 'c1', start_date: '2026-09-01', deadline: '2026-09-30', owner_id: 'u1', progress: 0, status: '进行中', contract_amount: 10000, billing_status: '未结算' } }, A);
  const pid = r.data && r.data.id; created.wb_projects.push(pid); rec('project.create', 'admin', true, r.code === '200' && !!pid, pid);
  r = call('project.update', { id: pid, fields: { progress: 30 } }, A); rec('project.update', 'admin', true, r.code === '200' && Number(r.data.progress) === 30);
  r = call('project.assign_client', { id: pid, client_id: 'c2' }, A); rec('project.assign_client', 'admin', true, r.code === '200' && r.data.client_id === 'c2');
  r = call('project.batch_create', { items: [{ name: 'MCPProbe_项目B', code: 'PRB2', client_id: 'c1', start_date: '2026-09-01', deadline: '2026-09-30', owner_id: 'u1', contract_amount: 5000, status: '进行中' }] }, A);
  const pbIds = (r.data && r.data.rows || []).map(x => x.id); created.wb_projects.push(...pbIds); rec('project.batch_create', 'admin', true, r.code === '200' && r.data.count === 1);
  r = call('project.delete', { id: pid }, M); rec('project.delete', 'member', '403', r.code);

  // ===== 任务 task.* =====
  r = call('task.list', {}, A); rec('task.list', 'admin', true, r.code === '200' && Array.isArray(r.data));
  const firstTask = (r.data && r.data[0] && r.data[0].id) || '';
  r = call('task.get', { id: firstTask }, A); rec('task.get', 'admin', true, r.code === '200' && r.data && r.data.id === firstTask);
  r = call('task.create', { fields: { title: 'MCPProbe_任务', detail: 'probe 详情', project: pid, owner_id: 'u7', cc: 'u4', prio: 'P2', due: '2026-09-30', lane: 'todo', tags: ['probe'] } }, A);
  const tid = r.data && r.data.id; created.wb_tasks.push(tid); rec('task.create', 'admin', true, r.code === '200' && !!tid, tid);
  r = call('task.update', { id: tid, fields: { prio: 'P1', sub: '1/3' } }, A); rec('task.update', 'admin', true, r.code === '200' && r.data.prio === 'P1');
  r = call('task.move', { id: tid, lane: 'doing' }, A); rec('task.move', 'admin', true, r.code === '200' && r.data.lane === 'doing');
  r = call('task.toggle', { id: tid, done: true }, A); rec('task.toggle', 'admin', true, r.code === '200' && r.data.done === true);
  r = call('task.batch_create', { items: [{ title: 'MCPProbe_T1', detail: 'probe 详情', project: pid, owner_id: 'u7', cc: 'u4', prio: 'P2', due: '2026-09-30', lane: 'todo' }, { title: 'MCPProbe_T2', detail: 'probe 详情', project: pid, owner_id: 'u7', cc: 'u4', prio: 'P2', due: '2026-09-30', lane: 'todo' }] }, A);
  const tbIds = (r.data && r.data.rows || []).map(x => x.id); created.wb_tasks.push(...tbIds); rec('task.batch_create', 'admin', true, r.code === '200' && r.data.count === 2);
  r = call('task.batch_update', { items: tbIds.map(id => ({ id, prio: 'P0' })) }, A); rec('task.batch_update', 'admin', true, r.code === '200' && r.data.count === 2);
  r = call('task.batch_move', { ids: tbIds, lane: 'review' }, A); rec('task.batch_move', 'admin', true, r.code === '200' && r.data.rows.every(x => x.lane === 'review'));
  r = call('task.batch_toggle', { ids: tbIds, done: true }, A); rec('task.batch_toggle', 'admin', true, r.code === '200' && r.data.rows.every(x => x.done === true));
  r = call('task.delete', { id: tid }, M); rec('task.delete', 'member', '403', r.code);
  r = call('task.batch_delete', { ids: tbIds }, M); rec('task.batch_delete', 'member', '403', r.code);

  // ===== 数据导入 data.import =====
  r = call('data.import', { table: 'wb_clients', format: 'csv', csv: 'name,level,status,owner_id\nMCPProbe_Imp1,A,签约,u1\nMCPProbe_Imp2,B,潜在,u4' }, A);
  const impIds = (r.data && r.data.rows || []).map(x => x.id); created.wb_clients.push(...impIds); rec('data.import(csv)', 'admin', true, r.code === '200' && r.data.count === 2);
  r = call('data.import', { table: 'wb_tasks', format: 'json', items: [{ title: 'MCPProbe_ImpT', project: pid, owner_id: 'u7', prio: 'P2' }] }, A);
  const impTIds = (r.data && r.data.rows || []).map(x => x.id); created.wb_tasks.push(...impTIds); rec('data.import(json)', 'admin', true, r.code === '200' && r.data.count === 1);
  r = call('data.import', { table: 'wb_users', items: [{ name: 'x' }] }, A); rec('data.import(非法表)', 'admin', '400', r.code);

  // ===== 审计 + 回滚 mcp.* =====
  r = call('mcp.audit.list', { target_table: 'wb_clients' }, A); rec('mcp.audit.list', 'admin', true, r.code === '200' && Array.isArray(r.data) && r.data.length > 0);
  r = call('mcp.audit.list', {}, M); rec('mcp.audit.list', 'member', '403', r.code);
  // 找到刚才 data.import(csv) 的审计并回滚（应删除 2 条导入客户）
  const audits = call('mcp.audit.list', { target_table: 'wb_clients' }, A).data || [];
  const impAudit = audits.find(x => x.method === 'import' && (x.target_id || '') === impIds.join(','));
  // ===== 项目文档 doc.*（正文在钉钉在线文档，只存链接）=====
  const prjList = call('project.list', {}, A);
  const prjId = (prjList.data && prjList.data[0] && prjList.data[0].id) || 'p1';
  r = call('doc.create', { fields: { project_id: prjId, title: 'MCPProbe_文档', type: '方案', url: 'https://alidocs.dingtalk.com/probe' } }, A);
  const did = r.data && r.data.id; rec('doc.create', 'admin', true, r.code === '200' && !!did, did);
  r = call('doc.list', { project_id: prjId }, A); rec('doc.list', 'admin', true, r.code === '200' && Array.isArray(r.data));
  r = call('doc.get', { id: did }, A); rec('doc.get', 'admin', true, r.code === '200' && r.data && String(r.data.url).indexOf('dingtalk') > -1);
  r = call('doc.update', { id: did, fields: { status: '定稿' }, evolution: 'probe：初稿之后补充了评审结论，状态转定稿' }, A);
  rec('doc.update（带演进说明）', 'admin', true, r.code === '200' && r.data && r.data.status === '定稿');
  r = call('doc.create', { fields: { project_id: prjId, title: '缺链接' } }, A);
  rec('doc.create 必填校验', 'admin', '400', r.code);
  r = call('doc.delete', { id: did }, A); rec('doc.delete', 'admin', true, r.code === '200');

  // ===== 任务附件 file.*（文件在钉钉知识库，只存链接）=====
  const taskList = call('task.list', {}, A);
  const taskId = (taskList.data && taskList.data[0] && taskList.data[0].id) || 't1';
  r = call('file.create', { fields: { task_id: taskId, title: 'MCPProbe_附件', url: 'https://alidocs.dingtalk.com/probe-file' } }, A);
  const fid = r.data && r.data.id; rec('file.create', 'admin', true, r.code === '200' && !!fid, fid);
  r = call('file.list', { task_id: taskId }, A); rec('file.list', 'admin', true, r.code === '200' && Array.isArray(r.data));
  r = call('file.create', { fields: { task_id: taskId, title: '缺链接' } }, A);
  rec('file.create 必填校验', 'admin', '400', r.code);
  r = call('file.delete', { id: fid }, M); rec('file.delete', 'member', '403', r.code);
  r = call('file.delete', { id: fid }, A); rec('file.delete', 'admin', true, r.code === '200');

  r = call('mcp.rollback', { audit_id: String(impAudit.id) }, M); rec('mcp.rollback', 'member', '403', r.code);
  r = call('mcp.rollback', { audit_id: String(impAudit.id) }, A); rec('mcp.rollback(admin)', 'admin', true, r.code === '200');
  if (r.code !== '200') console.error('  rollback 返回： code=' + r.code + ' ' + String(JSON.stringify(r.data || r)).slice(0, 300));
  const goneCheck = call('client.get', { id: impIds[0] }, A); rec('  ↳ 回滚后导入客户已删除', 'admin', true, goneCheck.code === '404');
  impIds.forEach(id => { const i = created.wb_clients.indexOf(id); if (i >= 0) created.wb_clients.splice(i, 1); });

  // ===== 清理所有临时数据（admin delete）=====
  let cleaned = 0;
  for (const id of created.wb_tasks) { if (id) { call('task.delete', { id }, A); cleaned++; } }
  for (const id of created.wb_settlements) { if (id) { call('settlement.delete', { id }, A); cleaned++; } }
  for (const id of created.wb_projects) { if (id) { call('project.delete', { id }, A); cleaned++; } }
  for (const id of created.wb_clients) { if (id) { call('client.delete', { id }, A); cleaned++; } }

  // 复核：种子客户应仍为 4
  const finalClients = call('client.list', {}, A).data || [];
  console.log('\n清理临时记录:', cleaned, '条 | 现存客户数:', finalClients.length, '(应为 4)');

  // ---- 输出矩阵 ----
  console.log('\n================ MCP 工具验证矩阵 ================');
  const byTool = {};
  results.forEach(x => { (byTool[x.tool] = byTool[x.tool] || []).push(x); });
  results.forEach(x => { console.log(`${x.ok ? '✓' : '✗'} [${x.who}] ${x.tool} → 期望 ${x.expect} 实得 ${x.got} ${x.note ? '(' + x.note + ')' : ''}`); });
  console.log('\n汇总: ' + pass + ' 通过 / ' + fail + ' 失败 / 共 ' + results.length + ' 项');
  try { fs.unlinkSync('pb.tmp'); } catch (e) {}
  try { fs.unlinkSync('pb_body.json'); } catch (e) {}
  process.exit(fail ? 1 : 0);
})();
