// verify.js —— 内部版（仅钉钉 OAuth）发布后探活。用 curl 传输 + 伪造会话 cookie（与 server 同 HMAC）。
const { execFileSync } = require('child_process');
const fs = require('fs');
const crypto = require('crypto');
const B = process.env.WB_BASE || 'http://localhost:8081';
const ADMIN_TOKEN = process.env.WB_MCP_ADMIN || '';   // 管理端 MCP Token 明文（部署后在后台创建/或 gen_seed 打印）
const MEMBER_TOKEN = process.env.WB_MCP_MEMBER || ''; // 成员端 MCP Token 明文
const SECRET = process.env.SESSION_SECRET || 'wb-project-synergy-2026'; // 必须与服务端一致（伪造会话用）
const log = console.log;
let pass = 0, fail = 0;
const chk = (name, cond, extra) => { if (cond) { pass++; log('  ✓ ' + name + (extra ? ' — ' + extra : '')); } else { fail++; log('  ✗ ' + name + (extra ? ' — ' + extra : '')); } };

const b64u = buf => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const forgeSession = u => { const b = b64u(JSON.stringify(Object.assign({ exp: Date.now() + 3600e3 }, u))); return b + '.' + b64u(crypto.createHmac('sha256', SECRET).update(b).digest()); };
const ADMIN_CK = forgeSession({ uid: 'u1', account: 'yueye', name: '月夜', role: 'admin', title: '技术负责人', img: 12 });
const MEMBER_CK = forgeSession({ uid: 'u7', account: 'taohua', name: '桃花', role: 'member', title: '技术工程师/讲师', img: 60 });

function curl(args) { return execFileSync('curl', ['-s'].concat(args), { encoding: 'utf8', maxBuffer: 1 << 26 }); }
const sessGet = (ck, path) => JSON.parse(curl(['-b', 'wb_session=' + ck, B + path]));
const sessData = (ck, path) => (sessGet(ck, path) || {}).data;
const sessSend = (ck, path, method, body) => JSON.parse(curl(['-b', 'wb_session=' + ck, '-X', method, '-H', 'Content-Type: application/json', '-d', JSON.stringify(body), B + path]));
function code(args) { try { return curl(['-o', 'cbody.tmp', '-w', '%{http_code}'].concat(args)).trim(); } catch (e) { return String(e.stdout || '').trim(); } }
function mcp(token, method, params) { const args = ['-X', 'POST', '-H', 'Content-Type: application/json', '-d', JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })]; if (token) args.push('-H', 'Authorization: Bearer ' + token); try { return JSON.parse(curl(args.concat([B + '/mcp']))); } catch (e) { return { parseError: String(e.message) }; } }
const sc = r => r && r.result && r.result.structuredContent;

log('===== 1) 管理员会话 + bootstrap（全量视角）=====');
const ab = sessData(ADMIN_CK, '/api/bootstrap');
chk('admin 伪造会话可用（bootstrap 200）', !!ab && !!ab.me);
chk('admin 收到 27 条任务', ab.tasks.length === 27, '实际 ' + ab.tasks.length);
chk('admin allowed_views 含 insights+admin', ab.allowed_views.includes('insights') && ab.allowed_views.includes('admin'));
chk('种子：4 客户 / 4 项目 / 5 结算 / 17 日程 / 4 文档 / 2 token', ab.clients.length === 4 && ab.projects.length === 4 && ab.settlements.length === 5 && ab.events.length === 17 && ab.docs.length === 4 && ab.mcpTokens.length === 2, `${ab.clients.length}/${ab.projects.length}/${ab.settlements.length}/${ab.events.length}/${ab.docs.length}/${ab.mcpTokens.length}`);

log('\n===== 2) 成员会话 + 任务按 owner_id 过滤 =====');
const mb = sessData(MEMBER_CK, '/api/bootstrap');
chk('member 只收到自己负责的 8 条任务', mb.tasks.length === 8 && mb.tasks.every(t => t.owner_id === 'u7'), '实际 ' + mb.tasks.length);
chk('member 导航隐藏 insights/admin', !mb.allowed_views.includes('insights') && !mb.allowed_views.includes('admin'));
chk('member bootstrap 不含 mcpTokens', !mb.mcpTokens);

log('\n===== 2b) 角色：月夜/木兰/夏花 = admin（后台账号数据核对）=====');
const users = sessData(ADMIN_CK, '/api/users');
const roleOf = id => (users.find(u => u.id === id) || {}).role;
chk('u1 月夜 / u4 木兰 / u5 夏花 均为 admin', roleOf('u1') === 'admin' && roleOf('u4') === 'admin' && roleOf('u5') === 'admin', ['u1:' + roleOf('u1'), 'u4:' + roleOf('u4'), 'u5:' + roleOf('u5')].join(' '));
chk('桃花 u7 为 member', roleOf('u7') === 'member');

log('\n===== 2c) 仅钉钉入口：密码/注册/演示匹配 已移除 =====');
chk('POST /auth/login 已移除 → 404', code(['-X', 'POST', '-H', 'Content-Type: application/json', '-d', '{"account":"yueye","password":"yy@2026"}', B + '/auth/login']) === '404');
chk('POST /auth/register 已移除 → 404', code(['-X', 'POST', '-H', 'Content-Type: application/json', '-d', '{"name":"x","account":"xx","password":"xxxxxx"}', B + '/auth/register']) === '404');
chk('POST /auth/dingtalk（演示匹配）已移除 → 404', code(['-X', 'POST', '-H', 'Content-Type: application/json', '-d', '{"dingtalk_userid":"0652634243857868"}', B + '/auth/dingtalk']) === '404');
const oauthCode = code(['-o', 'cbody.tmp', '-w', '%{http_code} %{redirect_url}', B + '/auth/dingtalk/oauth']);
chk('GET /auth/dingtalk/oauth → 302 到 login.dingtalk.com', code([B + '/auth/dingtalk/oauth']) === '302');
const roster = JSON.parse(curl([B + '/auth/dingtalk/roster'])).data;
const unbound = users.filter(u => !u.bound).length;
chk('roster 仅返回未绑定账号（数量==后台未绑定数）', Array.isArray(roster) && roster.length === unbound, roster.length + '/' + unbound);
chk('无 pending cookie 绑定 → 400', code(['-X', 'POST', '-H', 'Content-Type: application/json', '-d', '{"user_id":"u8"}', B + '/auth/dingtalk/bind']) === '400');

log('\n===== 2d) OAuth 未匹配→自助绑定（伪造 pending cookie）+ 解绑清理 =====');
const payload = { uni: 'TEST_UNI_9527', oid: 'TEST_OID_9527', nick: 'TestNick', mob: '', exp: Date.now() + 600000 };
const bseg = b64u(JSON.stringify(payload));
const pend = bseg + '.' + b64u(crypto.createHmac('sha256', SECRET).update(bseg).digest());
const bindRes = JSON.parse(curl(['-b', 'wb_ding_pending=' + pend, '-X', 'POST', '-H', 'Content-Type: application/json', '-d', JSON.stringify({ user_id: 'u8' }), B + '/auth/dingtalk/bind']));
chk('自助绑定返回 ok（bound）', bindRes.ok && bindRes.data && bindRes.data.bound === true, bindRes.data && bindRes.data.name);
const u8after = sessData(ADMIN_CK, '/api/users').find(x => x.id === 'u8');
chk('绑定后 u8.bound=true', u8after && u8after.bound === true);
sessSend(ADMIN_CK, '/api/users/u8', 'PATCH', { unbind: true });
const u8clean = sessData(ADMIN_CK, '/api/users').find(x => x.id === 'u8');
chk('解绑后 u8.bound=false（清理）', u8clean && u8clean.bound === false);

log('\n===== 2e) 管理员账号 CRUD =====');
const created = sessSend(ADMIN_CK, '/api/users', 'POST', { name: '临时验证号', account: 'tmpverify', title: '测试', role: 'member' });
const newUid = created.data && created.data.id;
chk('admin 新建账号成功', created.ok && !!newUid, newUid);
chk('新建账号默认未绑定', (sessData(ADMIN_CK, '/api/users').find(x => x.id === newUid) || {}).bound === false);
const promoted = sessSend(ADMIN_CK, '/api/users/' + newUid, 'PATCH', { role: 'admin' });
chk('admin 改角色为 admin', promoted.ok && (sessData(ADMIN_CK, '/api/users').find(x => x.id === newUid) || {}).role === 'admin');
chk('重复账号 → 409', code(['-b', 'wb_session=' + ADMIN_CK, '-X', 'POST', '-H', 'Content-Type: application/json', '-d', '{"name":"x","account":"tmpverify"}', B + '/api/users']) === '409');
const deleted = sessSend(ADMIN_CK, '/api/users/' + newUid, 'DELETE', {});
chk('admin 删除账号成功', deleted.ok);
chk('member GET /api/users → 403', code(['-b', 'wb_session=' + MEMBER_CK, B + '/api/users']) === '403');
chk('member POST /api/users → 403', code(['-b', 'wb_session=' + MEMBER_CK, '-X', 'POST', '-H', 'Content-Type: application/json', '-d', '{"name":"x","account":"hack"}', B + '/api/users']) === '403');

log('\n===== 3) 成员调管理/删除接口 → 403 =====');
chk('GET /api/admin/stats → 403', code(['-b', 'wb_session=' + MEMBER_CK, B + '/api/admin/stats']) === '403');
chk('DELETE /api/clients/c4 → 403', code(['-b', 'wb_session=' + MEMBER_CK, '-X', 'DELETE', B + '/api/clients/c4']) === '403');
chk('DELETE /api/settlements/s1 → 403', code(['-b', 'wb_session=' + MEMBER_CK, '-X', 'DELETE', B + '/api/settlements/s1']) === '403');
chk('POST /api/events (member) → 403', code(['-b', 'wb_session=' + MEMBER_CK, '-X', 'POST', '-H', 'Content-Type: application/json', '-d', '{"day":18,"title":"x","time":"09:00","color":"blue"}', B + '/api/events']) === '403');
chk('POST /api/projects (member) → 403', code(['-b', 'wb_session=' + MEMBER_CK, '-X', 'POST', '-H', 'Content-Type: application/json', '-d', '{"name":"x","client_id":"c1"}', B + '/api/projects']) === '403');
chk('member 可新增客户 → 200', (() => { const r = sessSend(MEMBER_CK, '/api/clients', 'POST', { name: 'MemberAddVerify', level: 'C', status: '潜在', owner_id: 'u7' }); return r.ok; })());

log('\n===== 4) 未登录 → 401 / 根路由 =====');
chk('无 cookie GET /api/bootstrap → 401', code([B + '/api/bootstrap']) === '401');
chk('GET / → 200（登录页）', code([B + '/']) === '200');

log('\n===== 5) MCP tools/list =====');
const tools = (mcp(ADMIN_TOKEN, 'tools/list').result || {}).tools || [];
chk('admin token tools/list 返回 35 工具', tools.length === 35, '实际 ' + tools.length);
chk('含批量与导入工具', tools.some(t => t.name === 'task.batch_create') && tools.some(t => t.name === 'data.import'));
chk('无 token → 401', code(['-X', 'POST', '-H', 'Content-Type: application/json', '-d', '{"jsonrpc":"2.0","id":1,"method":"tools/list"}', B + '/mcp']) === '401');
chk('错误 token → 401', code(['-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'Authorization: Bearer wrong', '-d', '{"jsonrpc":"2.0","id":1,"method":"tools/list"}', B + '/mcp']) === '401');

log('\n===== 6) member token delete/rollback → 403 =====');
chk('member client.delete → 403', code(['-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'Authorization: Bearer ' + MEMBER_TOKEN, '-d', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'client.delete', arguments: { id: 'c4' } } }), B + '/mcp']) === '403');
chk('member mcp.rollback → 403', code(['-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'Authorization: Bearer ' + MEMBER_TOKEN, '-d', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'mcp.rollback', arguments: { audit_id: '1' } } }), B + '/mcp']) === '403');
chk('member client.list → 200', !!sc(mcp(MEMBER_TOKEN, 'tools/call', { name: 'client.list', arguments: {} })));

log('\n===== 7) admin create → delete → rollback =====');
const cr = sc(mcp(ADMIN_TOKEN, 'tools/call', { name: 'client.create', arguments: { fields: { name: 'VerifyTempClient', contact: 'test', level: 'C', status: '潜在', owner_id: 'u1', industry: 'test' } } }));
const newId = cr && cr.id;
chk('admin client.create 成功', !!newId, newId);
sc(mcp(ADMIN_TOKEN, 'tools/call', { name: 'client.delete', arguments: { id: newId } }));
chk('删除后 client.get → 404', mcp(ADMIN_TOKEN, 'tools/call', { name: 'client.get', arguments: { id: newId } }).error === '记录不存在');
const au = sc(mcp(ADMIN_TOKEN, 'tools/call', { name: 'mcp.audit.list', arguments: { target_table: 'wb_clients' } })) || [];
const delA = au.find(x => x.method === 'delete' && x.target_id === newId);
chk('delete 已落审计', !!delA, delA && ('#' + delA.id));
sc(mcp(ADMIN_TOKEN, 'tools/call', { name: 'mcp.rollback', arguments: { audit_id: String(delA.id) } }));
const got = sc(mcp(ADMIN_TOKEN, 'tools/call', { name: 'client.get', arguments: { id: newId } }));
chk('回滚后记录已恢复', got && got.name === 'VerifyTempClient');
const creA = au.find(x => x.method === 'create' && x.target_id === newId);
sc(mcp(ADMIN_TOKEN, 'tools/call', { name: 'mcp.rollback', arguments: { audit_id: String(creA.id) } }));
chk('回滚 create 清理后 → 404', mcp(ADMIN_TOKEN, 'tools/call', { name: 'client.get', arguments: { id: newId } }).error === '记录不存在');

log('\n===== 8) MCP 批量 + 导入 + 甘特工期 =====');
const bc = sc(mcp(ADMIN_TOKEN, 'tools/call', { name: 'task.batch_create', arguments: { items: [{ title: 'BatchT1', project: 'p1', owner_id: 'u7', prio: 'P2', due: '8月28日' }, { title: 'BatchT2', project: 'p1', owner_id: 'u7', prio: 'P2', due: '8月29日' }] } }));
const bids = (bc && bc.rows ? bc.rows : []).map(r => r.id);
chk('task.batch_create 2 条', bc && bc.count === 2);
chk('member task.batch_delete → 403', code(['-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'Authorization: Bearer ' + MEMBER_TOKEN, '-d', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'task.batch_delete', arguments: { ids: bids } } }), B + '/mcp']) === '403');
sc(mcp(ADMIN_TOKEN, 'tools/call', { name: 'task.batch_delete', arguments: { ids: bids } }));
const auT = sc(mcp(ADMIN_TOKEN, 'tools/call', { name: 'mcp.audit.list', arguments: { target_table: 'wb_tasks' } })) || [];
const bdA = auT.find(x => x.method === 'batch_delete' && (x.target_id || '') === bids.join(','));
sc(mcp(ADMIN_TOKEN, 'tools/call', { name: 'mcp.rollback', arguments: { audit_id: String(bdA.id) } }));
chk('批量删除回滚后恢复', sc(mcp(ADMIN_TOKEN, 'tools/call', { name: 'task.get', arguments: { id: bids[0] } })).title === 'BatchT1');
const bcA = auT.find(x => x.method === 'batch_create' && (x.target_id || '') === bids.join(','));
sc(mcp(ADMIN_TOKEN, 'tools/call', { name: 'mcp.rollback', arguments: { audit_id: String(bcA.id) } }));
chk('回滚 batch_create 清理 → 404', mcp(ADMIN_TOKEN, 'tools/call', { name: 'task.get', arguments: { id: bids[0] } }).error === '记录不存在');
const imp = sc(mcp(ADMIN_TOKEN, 'tools/call', { name: 'data.import', arguments: { table: 'wb_clients', format: 'csv', csv: 'name,level,status,owner_id\nImpA,A,签约,u1\nImpB,B,潜在,u4' } }));
const impIds = (imp && imp.rows ? imp.rows : []).map(r => r.id);
chk('data.import CSV 导入 2 客户', imp && imp.count === 2);
const auC2 = sc(mcp(ADMIN_TOKEN, 'tools/call', { name: 'mcp.audit.list', arguments: { target_table: 'wb_clients' } })) || [];
const impA = auC2.find(x => x.method === 'import' && (x.target_id || '') === impIds.join(','));
sc(mcp(ADMIN_TOKEN, 'tools/call', { name: 'mcp.rollback', arguments: { audit_id: String(impA.id) } }));
chk('回滚导入后客户已清理', mcp(ADMIN_TOKEN, 'tools/call', { name: 'client.get', arguments: { id: impIds[0] } }).error === '记录不存在');
sessSend(ADMIN_CK, '/api/tasks/t2', 'PUT', { start_day: 18, end_day: 23, due: '8月23日' });
const t2r = sessData(ADMIN_CK, '/api/bootstrap').tasks.find(x => x.id === 't2');
chk('甘特 start_day/end_day 持久化', t2r && Number(t2r.start_day) === 18 && Number(t2r.end_day) === 23, t2r && (t2r.start_day + '~' + t2r.end_day));
sessSend(ADMIN_CK, '/api/tasks/t2', 'PUT', { start_day: null, end_day: null, due: '8月22日' });

log('\n===== 9) 埋点/管理后台数据源 =====');
const st = sessData(ADMIN_CK, '/api/admin/stats');
chk('埋点总数 > 0', st.totalEvents > 0, 'totalEvents=' + st.totalEvents);
chk('数据浏览器可读 wb_mcp_audit', (() => { const r = sessGet(ADMIN_CK, '/api/admin/table/wb_mcp_audit'); return r.ok && Array.isArray(r.data.rows); })());

log('\n===== 10) 原子权限：按账号授权/撤销即时生效 =====');
chk('perm-catalog 返回权限目录', (() => { const c = sessGet(ADMIN_CK, '/api/perm-catalog'); return c.ok && Array.isArray(c.data.catalog) && c.data.all.length >= 25; })());
sessSend(ADMIN_CK, '/api/users/u7', 'PATCH', { perms: ['clients', 'client.create', 'client.delete'] });
const pc1 = sessSend(ADMIN_CK, '/api/clients', 'POST', { name: 'PermProbe1', level: 'C', status: '潜在', owner_id: 'u1' }).data;
chk('授予 client.delete 后 member 可删客户', sessSend(MEMBER_CK, '/api/clients/' + pc1.id, 'DELETE', {}).ok === true);
chk('未授予 event.delete → member 删日程 403', code(['-b', 'wb_session=' + MEMBER_CK, '-X', 'DELETE', B + '/api/events/e1']) === '403');
sessSend(ADMIN_CK, '/api/users/u7', 'PATCH', { perms: [] });
const pc2 = sessSend(ADMIN_CK, '/api/clients', 'POST', { name: 'PermProbe2', level: 'C', status: '潜在', owner_id: 'u1' }).data;
chk('撤销授权后 member 删客户 → 403（回退默认）', code(['-b', 'wb_session=' + MEMBER_CK, '-X', 'DELETE', B + '/api/clients/' + pc2.id]) === '403');
sessSend(ADMIN_CK, '/api/clients/' + pc2.id, 'DELETE', {});

log('\n===== 11) MCP Token 绑定账号 + 工具范围 scopes =====');
const tk = sessSend(ADMIN_CK, '/api/mcp/tokens', 'POST', { name: 'ProbeScopedToken', role: 'member', owner_id: 'u7', scopes: ['client.list', 'client.get'] }).data;
const scopedToken = tk && tk.token;
chk('创建「绑定账号+限定范围」Token', !!scopedToken);
chk('范围内 client.list → 200', code(['-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'Authorization: Bearer ' + scopedToken, '-d', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'client.list', arguments: {} } }), B + '/mcp']) === '200');
chk('范围外 client.create → 403（scope 收敛）', code(['-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'Authorization: Bearer ' + scopedToken, '-d', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'client.create', arguments: { fields: { name: 'X' } } } }), B + '/mcp']) === '403');
const tokList = sessGet(ADMIN_CK, '/api/mcp/tokens').data;
const probeTok = tokList.find(t => t.name === 'ProbeScopedToken');
chk('Token 列表含绑定账号与范围', probeTok && probeTok.owner_name === '桃花' && probeTok.scopes.length === 2, probeTok && (probeTok.owner_name + '/' + (probeTok.scopes || []).join('+')));

log('\n========== 探活汇总: ' + pass + ' 通过 / ' + fail + ' 失败 ==========');
// 清理 member 新建的验证客户
try { const all = sc(mcp(ADMIN_TOKEN, 'tools/call', { name: 'client.list', arguments: {} })) || []; all.filter(c => c.name === 'MemberAddVerify').forEach(c => mcp(ADMIN_TOKEN, 'tools/call', { name: 'client.delete', arguments: { id: c.id } })); } catch (e) {}
try { fs.unlinkSync('cbody.tmp'); } catch (e) {}
process.exit(fail ? 1 : 0);
