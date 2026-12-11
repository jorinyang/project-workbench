// 项目协同工作台 —— 零 npm 依赖（Node 内置模块）
// 架构：QW Pages 动态页 + Supabase REST（运行时注入 SUPABASE_URL / SUPABASE_ANON_KEY）
// 权限服务端强制：admin 全量；member 只见自己 owner_id 的任务，管理/删除/MCP回滚一律 403
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const APP_NAME = '项目协同工作台';
const PORT = Number(process.env.PORT || 8081);
const HOST = process.env.HOST || '0.0.0.0';
const SB_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SB_KEY = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const SESSION_SECRET = process.env.SESSION_SECRET || 'wb-project-synergy-2026';
const COOKIE = 'wb_session', TTL = 7 * 24 * 3600e3;
const COOKIE_DT = 'wb_ding_pending';

// 钉钉企业内部应用凭证：必须通过环境变量注入（勿硬编码、勿提交仓库）
const DING_CLIENT_ID = process.env.DINGTALK_CLIENT_ID || '';
const DING_CLIENT_SECRET = process.env.DINGTALK_CLIENT_SECRET || '';
const DING_AUTH_URL = 'https://login.dingtalk.com/oauth2/auth';
// 「未来领域」这个组织的 ID。钉钉登录页默认不锁定组织：谁进来落在哪个组织，看他账号当前停在哪。
// exclusiveLogin + exclusiveCorpId 必须成对传，才能把登录锁死在应用所在的组织里。
// 不锁的后果：用户落在别的组织照样能换到令牌，但那个组织里没有本应用，
// 于是 users/me 直接 403 AccessTokenPermissionDenied，前端只能报「获取用户信息失败」。
const DING_CORP_ID = process.env.DINGTALK_CORP_ID || '';
const ID_PREFIX = { wb_clients: 'c_', wb_settlements: 's_', wb_projects: 'p_', wb_tasks: 't_', wb_events: 'e_', wb_task_comments: 'cm_', wb_milestones: 'ms_', wb_docs: 'd_', wb_task_files: 'f_', wb_subtasks: 'st_' };

/* ============ 列白名单（读写白名单，前端多余字段自动丢弃）============ */
const COLS = {
  wb_clients:     ['name', 'contact', 'phone', 'email', 'industry', 'level', 'status', 'owner_id', 'address', 'note'],
  wb_settlements: ['client_id', 'project_id', 'amount', 'received', 'status', 'due_date', 'paid_at', 'invoice_no', 'note'],
  wb_projects:    ['code', 'name', 'client_id', 'start_date', 'deadline', 'owner_id', 'progress', 'highlight', 'members', 'extra', 'total', 'done', 'overdue', 'days_left', 'status', 'contract_amount', 'billing_status'],
  wb_tasks:       ['title', 'detail', 'project', 'owner_id', 'creator_id', 'cc', 'prio', 'due', 'due_date', 'start_date', 'overdue', 'done', 'dir', 'lane', 'tags', 'sub', 'files', 'comments', 'highlight', 'start_day', 'end_day'],
  wb_events:      ['day', 'date', 'time', 'location', 'attendees', 'title', 'meta', 'color'],
  wb_task_comments: ['task_id', 'user_id', 'body'],
  wb_milestones:  ['project_id', 'date', 'title', 'note', 'done'],
  wb_versions:    ['entity_table', 'entity_id', 'action', 'actor_id', 'actor_role', 'source', 'fields', 'before_data', 'after_data', 'evolution'],
  wb_docs:        ['project_id', 'client_id', 'title', 'type', 'status', 'url', 'note', 'created_by'],
  wb_task_files:  ['task_id', 'title', 'url', 'created_by'],
  wb_subtasks:    ['task_id', 'title', 'done', 'owner_id', 'due_date', 'created_by'],
  wb_approvals:   ['entity_table', 'entity_id', 'action', 'fields', 'proposed_data', 'before_data', 'requester_id', 'requester_name', 'requester_role', 'blocked_by', 'status', 'reviewer_id', 'review_note'],
  wb_messages:    ['user_id', 'from_me', 'text'],
};
const ADMIN_TABLES = ['wb_users', 'wb_clients', 'wb_settlements', 'wb_projects', 'wb_tasks', 'wb_events', 'wb_messages', 'wb_tracking', 'wb_mcp_tokens', 'wb_mcp_audit', 'wb_approvals', 'wb_versions'];
const pick = (table, body) => { const o = {}; (COLS[table] || []).forEach(c => { if (c in body) o[c] = body[c]; }); return o; };

/* ============ 原子权限体系 ============ */
// 权限目录（分组），key 即原子权限；前端按此渲染授权开关
const PERM_CATALOG = [
  { group: '模块查看', perms: [['overview', '总览'], ['clients', '客户'], ['projects', '项目'], ['calendar', '日历'], ['tasks', '任务'], ['members', '成员'], ['insights', '数据看板'], ['admin', '管理后台']] },
  { group: '客户与结算', perms: [['client.create', '新建客户'], ['client.edit', '编辑客户'], ['client.delete', '删除客户'], ['settlement.create', '新建结算'], ['settlement.edit', '编辑结算'], ['settlement.delete', '删除结算']] },
  { group: '项目/任务/日程', perms: [['project.create', '新建项目'], ['project.edit', '编辑项目'], ['project.delete', '删除项目'], ['task.create', '新建任务'], ['task.edit', '编辑任务'], ['task.delete', '删除任务'], ['task.move', '看板/甘特调整'], ['event.create', '新建日程'], ['event.delete', '删除日程']] },
  { group: '后台/MCP/数据', perms: [['account.manage', '账号管理'], ['mcp.token.manage', 'MCP Token 管理'], ['mcp.audit.view', 'MCP 审计查看'], ['mcp.rollback', 'MCP 回滚'], ['data.import', '数据导入'], ['data.export', '数据导出']] },
];
const ALL_PERMS = PERM_CATALOG.reduce((a, g) => a.concat(g.perms.map(p => p[0])), []);
const VIEW_KEYS = ['overview', 'clients', 'projects', 'calendar', 'tasks', 'members', 'insights', 'settings', 'mcp', 'admin'];
// 「我的 MCP 接入」自助 Token 的标签前缀：员工自己领的 Token 用这个前缀标记，便于识别与轮换
const SELF_TOKEN_PREFIX = '自助接入 · ';
// member 默认权限（perms 为空时回退）：可看常规模块 + 增改客户/结算/任务，不可删除、不进后台/数据看板、不可新建项目/日程
const DEFAULT_MEMBER_PERMS = ['overview', 'clients', 'projects', 'calendar', 'tasks', 'members', 'client.create', 'client.edit', 'settlement.create', 'settlement.edit', 'task.create', 'task.edit', 'task.move', 'data.import'];
// MCP 工具 → 所需原子权限（读类映射到模块查看权限）
const TOOL_PERM = {
  'client.list': 'clients', 'client.get': 'clients', 'client.create': 'client.create', 'client.update': 'client.edit', 'client.delete': 'client.delete',
  'client.batch_create': 'client.create', 'client.batch_update': 'client.edit', 'client.batch_delete': 'client.delete',
  'settlement.list': 'clients', 'settlement.create': 'settlement.create', 'settlement.update': 'settlement.edit', 'settlement.delete': 'settlement.delete', 'settlement.batch_create': 'settlement.create',
  'project.list': 'projects', 'project.get': 'projects', 'project.create': 'project.create', 'project.update': 'project.edit', 'project.delete': 'project.delete', 'project.assign_client': 'project.edit', 'project.batch_create': 'project.create',
  'task.list': 'tasks', 'task.get': 'tasks', 'task.create': 'task.create', 'task.update': 'task.edit', 'task.delete': 'task.delete', 'task.move': 'task.move', 'task.toggle': 'task.edit',
  'task.batch_create': 'task.create', 'task.batch_update': 'task.edit', 'task.batch_move': 'task.move', 'task.batch_toggle': 'task.edit', 'task.batch_delete': 'task.delete',
  'data.import': 'data.import', 'mcp.audit.list': 'mcp.audit.view', 'mcp.rollback': 'mcp.rollback',
  // 新增的几类工具复用既有原子权限 —— 不加这条，member 拿着 Token 就能把别人的评论/里程碑/附件删掉
  'event.list': 'calendar', 'event.get': 'calendar', 'event.create': 'event.create', 'event.update': 'event.create', 'event.delete': 'event.delete', 'event.batch_create': 'event.create',
  'comment.list': 'tasks', 'comment.create': 'task.create', 'comment.update': 'task.edit', 'comment.delete': 'task.delete', 'comment.batch_create': 'task.create',
  'milestone.list': 'projects', 'milestone.get': 'projects', 'milestone.create': 'project.edit', 'milestone.update': 'project.edit', 'milestone.delete': 'project.delete', 'milestone.batch_create': 'project.edit',
  'doc.list': 'projects', 'doc.get': 'projects', 'doc.create': 'project.edit', 'doc.update': 'project.edit', 'doc.delete': 'project.delete', 'doc.batch_create': 'project.edit',
  'file.list': 'tasks', 'file.create': 'task.edit', 'file.update': 'task.edit', 'file.delete': 'task.delete',
  'subtask.list': 'tasks', 'subtask.create': 'task.create', 'subtask.update': 'task.edit', 'subtask.delete': 'task.delete', 'subtask.batch_create': 'task.create',
  'approval.list': 'admin', 'approval.approve': 'admin', 'approval.reject': 'admin',
};
const parsePerms = raw => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
// 注意：DB 迁移能力当前受套餐限制不可用，故不新增列。
// 原子权限复用已废弃的 wb_users.pwd_hash 列存储（密码登录已移除）；
// MCP Token 的「绑定账号 + 工具范围」以 JSON 编码进 wb_mcp_tokens.name 列。
const permsOf = user => parsePerms(user && user.pwd_hash);
// 有效权限：admin 角色拥有全部；member 用其 perms（空则回退默认）
function effPerms(user) {
  if (!user) return new Set();
  if (user.role === 'admin') return new Set(ALL_PERMS);
  const p = permsOf(user);
  return new Set(p.length ? p : DEFAULT_MEMBER_PERMS);
}
// MCP Token 名称列：兼容纯文本（旧 tk1/tk2）与 JSON（新：含 owner_id/scopes）
function unpackTokenName(name) {
  try { const o = JSON.parse(name); if (o && typeof o === 'object') return { label: o.label || 'MCP Token', owner_id: o.owner_id || '', scopes: Array.isArray(o.scopes) ? o.scopes : [] }; } catch (e) {}
  return { label: name || 'MCP Token', owner_id: '', scopes: [] };
}
const packTokenName = (label, ownerId, scopes) => JSON.stringify({ label: label || 'MCP Token', owner_id: ownerId || '', scopes: Array.isArray(scopes) ? scopes : [] });

/* ============ 静态演示常量（不入 10 表）============ */
// 这三块以前是写死的演示数据。现在一律在 bootstrap 里按库里的真实记录现算，
// 没有数据来源的如实留空或显示 0，不再拿假数充数。
const MILESTONES = [];
const DOCS = [];
const NOTIFICATIONS = [];
// 这张表以前整块是写死的假数字（求助 2940 次、回复速度 1h24min 之类）。现在只留字段名当空壳，
// 真值全部在 buildBootstrap 里从库里算。没有任何数据来源的指标一律是 0 / 「—」，不编。
const TEAM_METRICS = {
  goals: [], weekBars: [], weekLabels: [], weekDelta: 0, feed: [],
  helps: 0, helpReplied: [], helpPending: [],
  replySpeed: '—', avgSpeed: '—', onTime: '—',
  load: [],
};

// 财务数据只对财务和负责人开放。别人的接口返回里把这些字段抹掉，写入直接拦。
const FINANCE_FIELDS = {
  wb_projects: ['contract_amount', 'income', 'cost', 'billing_status'],
  wb_settlements: ['amount', 'received', 'status', 'due_date', 'paid_at', 'invoice_no'],
};
const isFinance = u => !!u && (u.role === 'admin' || u.is_finance === true || u.is_finance === 't' || u.is_finance === 'true');
const stripFinance = (table, rows, allow) => {
  const fs = FINANCE_FIELDS[table] || [];
  if (allow || !fs.length) return rows;
  const one = r => { if (!r || typeof r !== 'object') return r; const c = Object.assign({}, r); fs.forEach(f => { delete c[f]; }); return c; };
  return Array.isArray(rows) ? rows.map(one) : one(rows);
};

/* ============ 内容版本留痕 ============ */
// 每次改动都留一版：谁、什么时候、动了哪几个字段、改前改后。翻历史和回滚都靠它。
const recordVersion = async (table, id, action, beforeRow, afterRow, me, source, fields, evolution) => {
  try {
    await insertRow('wb_versions', {
      id: 'v_' + uuid().slice(0, 8), entity_table: table, entity_id: id, action: action || 'update',
      actor_id: me && me.id ? me.id : '', actor_role: me && me.role ? me.role : '', source: source || 'ui',
      fields: fields ? JSON.stringify(fields) : '', before_data: beforeRow ? JSON.stringify(beforeRow) : '',
      after_data: afterRow ? JSON.stringify(afterRow) : '', evolution: evolution || '',
    });
  } catch (e) { /* 留痕失败不拦正事，但要在控制台看得见 */ console.error('recordVersion 失败', e.message); }
};

// 24 小时内的写入按身份排位：管理员 > 项目负责人 > 项目参与人 > 其他。
// 24 小时之后的新写入按项目负责人 > 项目参与人 > 管理员 > 其他。冲突时按这个决定谁的写法留下。
const PRIORITY_FRESH = ['admin', 'project_owner', 'project_member', 'other'];
const PRIORITY_LATER = ['project_owner', 'project_member', 'admin', 'other'];
const RANK_CN = { admin: '管理员', project_owner: '项目负责人', project_member: '项目参与人', other: '其他用户' };
const rankCn = r => RANK_CN[r] || r;

// 一个人在这条记录上算什么身份。负责人看 owner_id，参与人看 members，其余按管理员 / 其他。
const entityRank = (table, row, userId, roleHint) => {
  if (roleHint === 'admin') return 'admin';
  if (!row || !userId) return 'other';
  if (row.owner_id && row.owner_id === userId) return 'project_owner';
  let members = row.members;
  if (typeof members === 'string') { try { members = JSON.parse(members); } catch (e) { members = []; } }
  if (Array.isArray(members) && members.indexOf(userId) >= 0) return 'project_member';
  return 'other';
};

// 这个字段最近是谁改的、多久以前 —— 用来判断现在这人有没有资格改。
const fieldLastWriter = (vers, field) => {
  for (const v of vers) {
    let fs = null; try { fs = v.fields ? JSON.parse(v.fields) : null; } catch (e) { fs = null; }
    if (Array.isArray(fs) && fs.indexOf(field) >= 0) return v;
    let after = null; try { after = v.after_data ? JSON.parse(v.after_data) : null; } catch (e) { after = null; }
    if (after && !Array.isArray(after) && Object.prototype.hasOwnProperty.call(after, field)) return v;
  }
  return null;
};

// 低排位的人要覆盖高排位的人写的内容，就发审批给管理员，不直接改。
const conflictCheck = async (table, id, patch, userId, roleHint) => {
  const vers = (await getAll('wb_versions', { order: 'created_at.desc' }))
    .filter(v => v.entity_table === table && v.entity_id === id).slice(0, 200);
  const row = await getRow(table, id);
  const users = await getAll('wb_users');
  const nameOf = uid => (users.find(x => x.id === uid) || {}).name || uid || '别人';
  const changed = Object.keys(patch || {}).filter(k => patch[k] !== undefined);
  let blockedBy = '', blockedFields = [];
  for (const f of changed) {
    const last = fieldLastWriter(vers, f);
    if (!last || last.actor_id === userId) continue;
    const hours = (Date.now() - new Date(last.created_at).getTime()) / 3600000;
    const order = hours <= 24 ? PRIORITY_FRESH : PRIORITY_LATER;
    const theirs = entityRank(table, row, last.actor_id, last.actor_role);
    const mine = entityRank(table, row, userId, roleHint);
    if (order.indexOf(theirs) < order.indexOf(mine)) {
      if (!blockedBy) blockedBy = nameOf(last.actor_id) + '（' + rankCn(theirs) + '）';
      blockedFields.push(f);
    }
  }
  return { blocked: !!blockedBy, blockedBy, blockedFields };
};

/* ============ scrypt / session ============ */
// Token 明文要用的时候还得能取回来：用服务端密钥对称加密存一份。
// 这比只存哈希弱一档，是「随时能复制」换来的代价，但至少不是明文入库。
const encKey = () => crypto.createHash('sha256').update('mcp-token-enc:' + (process.env.SESSION_SECRET || '')).digest();
const encToken = plain => {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const d = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return [iv.toString('base64'), c.getAuthTag().toString('base64'), d.toString('base64')].join(':');
};
const decToken = s => {
  try {
    const [iv, tag, d] = String(s).split(':');
    const c = crypto.createDecipheriv('aes-256-gcm', encKey(), Buffer.from(iv, 'base64'));
    c.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([c.update(Buffer.from(d, 'base64')), c.final()]).toString('utf8');
  } catch (e) { return ''; }
};

const hashPw = pw => { const s = crypto.randomBytes(16).toString('hex'); return s + ':' + crypto.scryptSync(pw, s, 64).toString('hex'); };
const verifyPw = (pw, stored) => {
  if (!stored || !stored.includes(':')) return false;
  const [s, h] = stored.split(':'); const t = crypto.scryptSync(String(pw), s, 64).toString('hex');
  const a = Buffer.from(h, 'hex'), b = Buffer.from(t, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const b64u = buf => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const b64ud = s => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Buffer.from(s, 'base64').toString('utf8'); };
const sign = p => { const b = b64u(JSON.stringify(p)); return b + '.' + b64u(crypto.createHmac('sha256', SESSION_SECRET).update(b).digest()); };
const verify = t => {
  if (!t || !t.includes('.')) return null;
  const [b, s] = t.split('.');
  if (b64u(crypto.createHmac('sha256', SESSION_SECRET).update(b).digest()) !== s) return null;
  try { const o = JSON.parse(b64ud(b)); return o.exp > Date.now() ? o : null; } catch { return null; }
};
const uuid = () => crypto.randomUUID();
const genId = table => (ID_PREFIX[table] || 'x_') + uuid().slice(0, 8);

// 轻量 CSV 解析（支持双引号包裹与转义）
function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  const s = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else { if (ch === '"') q = true; else if (ch === ',') { row.push(cur); cur = ''; } else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; } else cur += ch; }
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  const clean = rows.filter(r => r.some(c => String(c).trim() !== ''));
  if (clean.length < 2) return [];
  const header = clean[0].map(h => h.trim());
  return clean.slice(1).map(r => { const o = {}; header.forEach((h, i) => { o[h] = (r[i] == null ? '' : String(r[i])).trim(); }); return o; });
}
const NUM_COLS = { wb_settlements: ['amount', 'received'], wb_projects: ['progress', 'extra', 'total', 'done', 'overdue', 'days_left', 'contract_amount'], wb_tasks: ['files', 'comments', 'start_day', 'end_day'] };
const BOOL_COLS = { wb_projects: ['highlight'], wb_tasks: ['overdue', 'done', 'highlight'], wb_milestones: ['done'], wb_subtasks: ['done'] };
function coerceRow(table, row) {
  const r = Object.assign({}, row);
  (NUM_COLS[table] || []).forEach(c => { if (c in r && r[c] !== '' && r[c] != null) r[c] = Number(r[c]); });
  (BOOL_COLS[table] || []).forEach(c => { if (c in r && r[c] != null && r[c] !== '') r[c] = (r[c] === true || r[c] === 'true' || r[c] === '1' || r[c] === '是'); });
  return r;
}
// 钉钉昵称 与 账号登记信息（花名/钉钉姓名）一致性核验
function nickMatchesAccount(nick, u) {
  if (!nick) return false;
  const dn = String(u.dingtalk_name || ''), nm = String(u.name || '');
  if (nm && (nick === nm || nick.includes(nm) || nm.includes(nick))) return true;
  if (dn && (dn.includes(nick) || nick.includes(dn))) return true;
  const mm = dn.match(/[【(（]([^】)）]+)[】)）]/); // 钉钉姓名里的花名，如 冯杰楠【木兰】
  if (mm && (mm[1] === nick || nick.includes(mm[1]) || mm[1].includes(nick))) return true;
  return false;
}
// 钉钉 OAuth users/me → wb_users 匹配（unionid > openid > mobile > 唯一昵称匹配）
async function findUserByDing(info) {
  const users = await getAll('wb_users');
  // userid 是钉钉给员工的账号 ID，比昵称硬得多，能拿到就优先认
  if (info.userid) { const u = users.find(x => x.dingtalk_userid === info.userid); if (u) return { u, exact: true }; }
  if (info.unionId) { const u = users.find(x => x.dingtalk_unionid === info.unionId); if (u) return { u, exact: true }; }
  if (info.openId) { const u = users.find(x => x.dingtalk_openid === info.openId); if (u) return { u, exact: true }; }
  if (info.mobile) { const u = users.find(x => x.dingtalk_mobile === info.mobile); if (u) return { u }; }
  const nick = String(info.nick || '').trim();
  if (nick) { const hits = users.filter(u => nickMatchesAccount(nick, u)); if (hits.length === 1) return { u: hits[0] }; }
  return { u: null };
}

/* ============ Supabase REST ============ */
async function sb(method, table, opts = {}) {
  const headers = { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, Accept: 'application/json' };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.prefer) headers.Prefer = opts.prefer;
  let qs = '';
  if (opts.select || opts.filters || opts.order || opts.limit) {
    const p = new URLSearchParams();
    if (opts.select) p.set('select', opts.select);
    (opts.filters || []).forEach(f => p.append(f[0], f[1]));
    if (opts.order) p.set('order', opts.order);
    if (opts.limit) p.set('limit', String(opts.limit));
    qs = '?' + p.toString();
  }
  const res = await fetch(SB_URL + '/rest/v1/' + table + qs, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  if (res.status === 204) return [];
  const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw Object.assign(new Error((data && data.message) || 'supabase ' + res.status), { status: res.status });
  return data;
}
const getAll = (table, opts) => sb('GET', table, Object.assign({ select: '*' }, opts || {}));
const getRow = async (table, id) => { const r = await sb('GET', table, { select: '*', filters: [['id', 'eq.' + id]] }); return r[0] || null; };
const insertRow = async (table, body) => { const r = await sb('POST', table, { body, prefer: 'return=representation' }); return r[0]; };
const patchRow = async (table, id, body) => { await sb('PATCH', table + '?id=eq.' + encodeURIComponent(id), { body, prefer: 'return=minimal' }); };
const delRow = async (table, id) => { await sb('DELETE', table + '?id=eq.' + encodeURIComponent(id), { prefer: 'return=minimal' }); };

const parseJson = (raw, dflt) => { try { const v = JSON.parse(raw); return v == null ? dflt : v; } catch { return dflt; } };
const decodeRow = (t, r) => {
  if (!r) return r;
  if (t === 'wb_projects') return Object.assign({}, r, { members: parseJson(r.members, []) });
  if (t === 'wb_tasks') return Object.assign({}, r, { tags: parseJson(r.tags, []) });
  return r;
};

/* ============ HTTP 工具 ============ */
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
const ok = (res, data) => json(res, 200, { ok: true, data });
const bad = (res, code, msg) => json(res, code, { ok: false, error: msg });
function readBody(req) { return new Promise(r => { let b = ''; req.on('data', c => { b += c; if (b.length > 4e6) req.destroy(); }); req.on('end', () => { try { r(b ? JSON.parse(b) : {}); } catch { r({}); } }); }); }
// 原样返回请求体：钉钉登录回调允许用表单 POST 提交 authCode（form 提交能天然跟随 302 并种 Cookie）
function readRawBody(req) { return new Promise(r => { let b = ''; req.on('data', c => { b += c; if (b.length > 1e5) req.destroy(); }); req.on('end', () => r(b)); }); }
const NEED_LEAD = '该操作需要部门负责人权限，请联系管理员';

/* ============ 埋点 ============ */
async function track(user_id, event, detail) { try { await insertRow('wb_tracking', { user_id: user_id || null, event, detail: detail || '' }); } catch (e) { console.error('[track]', e.message); } }

/* ============ 钉钉登录链路追踪 ============ */
// 为什么单独做一条追踪：钉钉登录失败时，用户看到的是「钉钉自己的页面」（扫码页 / 一直转圈的
// 「登录中」），浏览器端拿不到任何可回传的信息；如果服务端只在登录成功后才写记录，就会变成
// 「用户说卡住了，日志里却什么都没有」——2026-09-28 张巍反馈时正是这个局面。
// 所以这里把每一步都落一条：谁、什么设备、从哪个 host 来、走到哪一步、钉钉返回了什么。
async function traceLogin(step, req, extra) {
  try {
    const h = (req && req.headers) || {};
    const ua = String(h['user-agent'] || '');
    const dev = /DingTalk/i.test(ua) ? '钉钉客户端'
      : (/MicroMessenger/i.test(ua) ? '微信'
        : (/Mobile|Android|iPhone|iPad/i.test(ua) ? '手机浏览器' : '电脑浏览器'));
    const bits = [step, dev,
      'host=' + (h['x-forwarded-host'] || h.host || '-'),
      'ip=' + String(h['x-real-ip'] || h['x-forwarded-for'] || '-').split(',')[0].trim()];
    if (h.referer) bits.push('from=' + String(h.referer).slice(0, 120));
    Object.keys(extra || {}).forEach(k => { const v = extra[k]; if (v !== '' && v != null) bits.push(k + '=' + String(v).slice(0, 200)); });
    bits.push('ua=' + ua.slice(0, 110));
    await insertRow('wb_tracking', { user_id: null, event: '钉钉登录追踪', detail: bits.join(' · ') });
  } catch (e) { console.error('[traceLogin]', e.message); }
}
const shortId = s => (s ? String(s).slice(0, 10) + '…' : '');

// 网页端写入走同一套规则：先过优先级检查，改完留一版。
/* ============ 钉钉机器人推送 ============
   机器人就是现有的那个钉钉应用（ClientID 即 robotCode）。发单聊消息调
   /v1.0/robot/oToMessages/batchSend 就行 —— stream 和 http 回调都是「收消息」用的，
   只往外推提醒的话两种都不用配。开关存在 wb_users.notif_prefs，不打开就不发。 */
const DING_API = 'https://api.dingtalk.com';
let dingTok = { v: '', exp: 0 };
async function dingToken() {
  if (dingTok.v && Date.now() < dingTok.exp - 60000) return dingTok.v;
  const r = await fetch(DING_API + '/v1.0/oauth2/accessToken', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appKey: process.env.DINGTALK_CLIENT_ID, appSecret: process.env.DINGTALK_CLIENT_SECRET }),
  });
  const j = await r.json();
  if (!j || !j.accessToken) throw new Error('拿钉钉 access_token 失败：' + JSON.stringify(j).slice(0, 160));
  dingTok = { v: j.accessToken, exp: Date.now() + (Number(j.expireIn) || 7200) * 1000 };
  return dingTok.v;
}
async function dingSend(userIds, title, text, dryRun) {
  const ids = (Array.isArray(userIds) ? userIds : [userIds]).filter(Boolean);
  const payload = { robotCode: process.env.DINGTALK_CLIENT_ID, userIds: ids, msgKey: 'sampleText', msgParam: JSON.stringify({ content: (title ? title + '：' : '') + text }) };
  if (dryRun) return { dryRun: true, payload };
  const tok = await dingToken();
  const r = await fetch(DING_API + '/v1.0/robot/oToMessages/batchSend', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-acs-dingtalk-access-token': tok },
    body: JSON.stringify(payload),
  });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
}
const notifOn = (u, kind) => {
  let p = {}; try { p = u && u.notif_prefs ? JSON.parse(u.notif_prefs) : {}; } catch (e) {}
  return p['notif_' + kind] === true;   // 默认关，得用户自己在设置里打开才推
};
async function notifyUser(userId, kind, title, text, dryRun) {
  try {
    const u = await getRow('wb_users', userId);
    if (!u) return { skipped: '账号不存在' };
    if (!notifOn(u, kind) && !dryRun) return { skipped: '开关没打开' };
    const did = u.dingtalk_userid || u.dingtalk_openid;
    if (!did) return { skipped: '没绑定钉钉' };
    const r = await dingSend([did], title, text, dryRun);
    if (!dryRun) await track(userId, '钉钉提醒', kind + ' · ' + String(title).slice(0, 40) + ' · ' + JSON.stringify(r).slice(0, 100));
    return r;
  } catch (e) {
    if (!dryRun) await track(userId, '钉钉提醒失败', kind + ' · ' + e.message);
    return { error: e.message };
  }
}

async function standupText(meId) {
  const all = (await getAll('wb_tasks', { order: 'id.asc' })).map(t => decodeRow('wb_tasks', t));
  const today = new Date().toISOString().slice(0, 10);
  const dueToday = all.filter(t => !t.done && String(t.due_date || '').slice(0, 10) === today);
  const mine = all.filter(t => t.owner_id === meId && !t.done);
  const late = all.filter(t => !t.done && t.overdue);
  return ['今天到期 ' + dueToday.length + ' 项', '你手上待推进 ' + mine.length + ' 项', '全团队超期 ' + late.length + ' 项']
    .concat(late.slice(0, 5).map(t => '· 超期：' + t.title)).join('\n');
}

const uiUpdate = async (table, id, patch, me) => {
  const conflict = await conflictCheck(table, id, patch, me ? me.id : '', me ? me.role : '');
  if (conflict.blocked) {
    const before = await getRow(table, id);
    const ap = await insertRow('wb_approvals', {
      id: 'ap_' + uuid().slice(0, 8), entity_table: table, entity_id: id, action: 'update',
      fields: JSON.stringify(conflict.blockedFields), proposed_data: JSON.stringify(patch),
      before_data: before ? JSON.stringify(before) : '',
      requester_id: me ? me.id : '', requester_name: me ? me.name : '', requester_role: me ? me.role : '',
      blocked_by: conflict.blockedBy, status: 'pending',
    });
    return { error: '这次要改的内容是 ' + conflict.blockedBy + ' 写的，你的优先级不够，已发审批给管理员（' + ap.id + '）。通过后才生效，现在没改。' };
  }
  const before = await getRow(table, id);
  await patchRow(table, id, patch);
  const after = await getRow(table, id);
  await recordVersion(table, id, 'update', before, after, me, 'ui', Object.keys(patch), '');
  return { ok: true };
};

/* ============ MCP 审计 ============ */
async function writeAudit(a) {
  const row = await insertRow('wb_mcp_audit', {
    actor: a.actor, actor_role: a.actor_role, tool: a.tool, method: a.method,
    target_table: a.target_table, target_id: a.target_id == null ? null : String(a.target_id),
    before_data: a.before_data === undefined ? null : JSON.stringify(a.before_data),
    after_data: a.after_data === undefined ? null : JSON.stringify(a.after_data),
    status: a.status || 'success', rollback_of: a.rollback_of == null ? null : a.rollback_of,
  });
  // 同一件事也写进内容版本表。翻历史、比对改前改后都看这张，不翻审计日志。
  // actor_id 一律存账号 id —— 冲突判断要拿它跟 owner_id 比，存姓名或留空都比不上。
  // actor 是 Token 名（里面带 owner_id），先从它解，解不出来再按名字查账号。
  let uid = a.actor_id || '';
  if (!uid) { try { uid = (unpackTokenName(a.actor || '') || {}).owner_id || ''; } catch (e) { uid = ''; } }
  if (!uid) { try { uid = ((await getAll('wb_users')).find(x => x.name === a.actor) || {}).id || ''; } catch (e) { uid = ''; } }
  const ids = String(a.target_id == null ? '' : a.target_id).split(',').filter(Boolean).slice(0, 20);
  // 只记真正被改动的字段，冲突判断才不会一刀切。
  let changed = null;
  if (a.before_data && a.after_data && !Array.isArray(a.before_data) && !Array.isArray(a.after_data)) {
    changed = Object.keys(a.after_data).filter(k => JSON.stringify(a.before_data[k]) !== JSON.stringify(a.after_data[k]));
  }
  for (const id of ids) {
    await recordVersion(a.target_table, id, a.method, a.before_data, a.after_data,
      { id: uid, role: a.actor_role || '' }, 'mcp', changed, a.evolution || '');
  }
  return row;
}

/* ============ 权限 ============ */
const isAdmin = me => me && me.role === 'admin';
const GRANTABLE_NAV_ADMIN = ['insights', 'admin'];

/* ============ MCP 工具定义 ============ */
// 创建时的必填项。缺了就把要补什么一条条说清楚，别让 agent 建出半条记录再回头猜。
// 每项给若干候选列名，有一个填了就算过（比如截止时间填 due 或 due_date 都行）。
// 可选项（日程的详情、项目的参与人）不放这里。
const REQUIRED = {
  wb_tasks: [
    { label: '任务名称', keys: ['title'] },
    { label: '任务详情', keys: ['detail'] },
    { label: '截止时间', keys: ['due', 'due_date'] },
    { label: '执行人', keys: ['owner_id'] },
    { label: '抄送人', keys: ['cc'] },
  ],
  wb_events: [
    { label: '主题', keys: ['title'] },
    { label: '时间', keys: ['date', 'day', 'time'] },
    { label: '地点', keys: ['location'] },
    { label: '参与人', keys: ['attendees'] },
  ],
  wb_projects: [
    { label: '归属客户', keys: ['client_id'] },
    { label: '周期', keys: ['deadline', 'start_date'] },
    { label: '预算', keys: ['contract_amount'] },
    { label: '项目负责人', keys: ['owner_id'] },
  ],
  wb_clients: [
    { label: '全称', keys: ['name'] },
    { label: '对接人', keys: ['contact'] },
  ],
  wb_task_comments: [
    { label: '所属任务', keys: ['task_id'] },
    { label: '评论内容', keys: ['body'] },
  ],
  wb_milestones: [
    { label: '所属项目', keys: ['project_id'] },
    { label: '日期', keys: ['date'] },
    { label: '标题', keys: ['title'] },
  ],
  wb_docs: [
    { label: '所属项目', keys: ['project_id'] },
    { label: '文档标题', keys: ['title'] },
    { label: '类型', keys: ['type'] },
    { label: '钉钉文档链接', keys: ['url'] },
  ],
  wb_task_files: [
    { label: '所属任务', keys: ['task_id'] },
    { label: '附件标题', keys: ['title'] },
    { label: '钉钉知识库链接', keys: ['url'] },
  ],
  wb_subtasks: [
    { label: '所属任务', keys: ['task_id'] },
    { label: '子任务标题', keys: ['title'] },
  ],
};
const isBlankVal = v => v === undefined || v === null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length);
const missingRequired = (table, obj) => (REQUIRED[table] || [])
  .filter(g => !g.keys.some(k => !isBlankVal(obj[k]))).map(g => g.label);

// MCP 工具的字段说明。agent 建 / 改记录时按这个来，不用猜字段名。
const FIELD_DESC = {
  wb_clients: { name: '客户全称', contact: '对接人', phone: '电话', email: '邮箱', industry: '行业', level: '级别', status: '状态', owner_id: '负责人 id', address: '地址', note: '备注', settle_terms: '结算方式' },
  wb_projects: { code: '项目编号', name: '项目名', client_id: '归属客户 id', start_date: '周期起', deadline: '周期止', owner_id: '项目负责人 id', contract_amount: '合同额', income: '确认营收', cost: '项目成本', progress: '进度百分比', days_left: '剩余天数', members: '参与人 id 数组', highlight: '是否重点', status: '状态', billing_status: '结算状态', note: '备注' },
  wb_tasks: { title: '任务名称', detail: '任务详情', project: '所属项目 id', owner_id: '执行人 id', cc: '抄送人 id 数组', prio: 'P0/P1/P2', due: '截止时间（10月15日 或 2026-10-15）', due_date: '截止日期', start_date: '起始日期', sub: '子任务进度', lane: '泳道 todo/doing/review/done', tags: '标签数组', done: '是否完成', overdue: '是否逾期', highlight: '是否重点', files: '附件数', comments: '评论数' },
  wb_events: { title: '主题', date: '日期', time: '时间', duration: '时长（分钟）', repeat: '重复 none/daily/weekly/monthly', remind: '提前提醒（分钟）', location: '地点', attendees: '参与人', meta: '详情（可选）', color: '颜色', day: '当月几号（兼容旧数据）' },
  wb_settlements: { client_id: '客户 id', project_id: '项目 id', amount: '应收金额', received: '已收金额', status: '状态', due_date: '约定回款日', paid_at: '实收日期', invoice_no: '发票号', note: '备注' },
  wb_task_comments: { task_id: '所属任务 id', user_id: '发言人 id', body: '评论内容' },
  wb_milestones: { project_id: '所属项目 id', date: '日期', title: '标题', note: '说明', done: '是否完成' },
  wb_docs: { project_id: '所属项目 id', client_id: '所属客户 id', title: '文档标题', type: '类型（方案/需求/评审/交付物/其他）', status: '状态', url: '钉钉在线文档链接', note: '备注' },
  wb_task_files: { task_id: '所属任务 id', title: '附件标题', url: '钉钉知识库文档链接' },
  wb_subtasks: { task_id: '所属任务 id', title: '子任务标题', done: '是否完成', owner_id: '执行人 id', due_date: '截止日期', created_by: '发起人 id' },
};
function fieldSchema(ent) {
  const tbl = MCP_ENTITY[ent], fd = FIELD_DESC[tbl] || {};
  const req = (REQUIRED[tbl] || []).map(g => g.label);
  return {
    type: 'object',
    description: 'create/update 的字段对象' + (req.length ? '。创建必填：' + req.join(' / ') : '') + (Object.keys(fd).length ? '；可填字段见下' : ''),
    properties: Object.keys(fd).reduce((o, k) => { o[k] = { type: 'string', description: fd[k] }; return o; }, {}),
  };
}

const MCP_ENTITY = { client: 'wb_clients', settlement: 'wb_settlements', project: 'wb_projects', task: 'wb_tasks', event: 'wb_events', comment: 'wb_task_comments', milestone: 'wb_milestones', approval: 'wb_approvals', doc: 'wb_docs', file: 'wb_task_files', subtask: 'wb_subtasks' };
const MCP_TOOLS = [
  'client.list', 'client.get', 'client.create', 'client.update', 'client.delete',
  'client.batch_create', 'client.batch_update', 'client.batch_delete',
  'settlement.list', 'settlement.create', 'settlement.update', 'settlement.delete', 'settlement.batch_create',
  'project.list', 'project.get', 'project.create', 'project.update', 'project.delete', 'project.assign_client', 'project.batch_create',
  'task.list', 'task.get', 'task.create', 'task.update', 'task.delete', 'task.move', 'task.toggle',
  'task.batch_create', 'task.batch_update', 'task.batch_move', 'task.batch_toggle', 'task.batch_delete',
  'event.list', 'event.create', 'event.update', 'event.delete', 'event.batch_create',
  'comment.list', 'comment.create', 'comment.update', 'comment.delete', 'comment.batch_create',
  'milestone.list', 'milestone.get', 'milestone.create', 'milestone.update', 'milestone.delete', 'milestone.batch_create',
  'approval.list', 'approval.approve', 'approval.reject',
  'doc.list', 'doc.get', 'doc.create', 'doc.update', 'doc.delete', 'doc.batch_create',
  'file.list', 'file.create', 'file.update', 'file.delete',
  'subtask.list', 'subtask.create', 'subtask.update', 'subtask.delete', 'subtask.batch_create',
  'data.import',
  'mcp.audit.list', 'mcp.rollback',
].map(name => {
  const [ent, act] = name.split('.');
  const write = ['create', 'update', 'delete', 'move', 'toggle', 'assign_client', 'rollback', 'import', 'approve', 'reject'].includes(act) || act.startsWith('batch_');
  const del = ['delete', 'rollback', 'batch_delete'].includes(act);
  return {
    name,
    description: { client: '客户', settlement: '结算', project: '项目', task: '任务', event: '日程', comment: '任务评论', milestone: '项目里程碑', approval: '改动审批', doc: '项目文档', file: '任务附件', subtask: '子任务', mcp: '审计', data: '数据' }[ent] + ' ' + act + (del ? '（仅 admin）' : '') + (act === 'create' || act === 'batch_create' ? '（必填信息不全时会列出让补）' : '') + (name === 'approval.approve' || name === 'approval.reject' ? '（仅负责人可处理）' : '') + ((ent === 'doc' || ent === 'file') && (act === 'create' || act === 'batch_create' ? '；只存钉钉文档/知识库链接，不上传文件' : '')),
    inputSchema: {
      type: 'object',
      properties: Object.assign({ id: { type: 'string', description: '目标记录 id（get/update/delete/move/toggle 用）' } },
        ent === 'mcp' ? { audit_id: { type: 'string' }, tool: { type: 'string' }, target_table: { type: 'string' }, actor: { type: 'string' } }
          : { fields: fieldSchema(ent), lane: { type: 'string', description: 'task.move/batch_move 目标泳道' }, done: { type: 'boolean', description: 'task.toggle/batch_toggle 目标状态' }, client_id: { type: 'string', description: 'project.assign_client 客户 id' }, evolution: { type: 'string', description: '可选：你对这条记录事件演进的判断，随版本一起存下来' }, items: { type: 'array', description: 'batch_create/batch_update 的对象数组（update 每项需含 id）' }, ids: { type: 'array', description: 'batch_delete/batch_move/batch_toggle 的 id 数组' }, table: { type: 'string', description: 'data.import 目标表：wb_clients/wb_settlements/wb_projects/wb_tasks/wb_events' }, format: { type: 'string', description: 'data.import 格式：csv 或 json' }, csv: { type: 'string', description: 'data.import 的 CSV 文本（首行为列名）' } }),
      required: [],
    },
    _ent: ent, _act: act, _write: write, _delete: del,
  };
});

// 通过明文 token 找到对应记录
// 支持三种携带方式（有些客户端界面不支持自定义请求头，只能把 token 放 URL 上）：
//   ① Authorization: Bearer <token>   ← 推荐
//   ② x-mcp-token: <token>
//   ③ <endpoint>?token=<token>（也接受 ?key=）
async function authMcp(req) {
  const auth = req.headers['authorization'] || '';
  let token = '';
  if (/^Bearer\s+/i.test(auth)) token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token && req.headers['x-mcp-token']) token = String(req.headers['x-mcp-token']).trim();
  if (!token) {
    try {
      const u = new URL(req.url, 'http://x');
      token = (u.searchParams.get('token') || u.searchParams.get('key') || '').trim();
    } catch (e) { /* 忽略 */ }
  }
  if (!token) return { code: 401, error: '缺少 MCP Token' };
  const toks = await getAll('wb_mcp_tokens');
  for (const t of toks) {
    if (t.active && verifyPw(token, t.token_hash)) {
      try { await patchRow('wb_mcp_tokens', t.id, { last_used_at: new Date().toISOString() }); } catch (e) {}
      // 有效权限：admin 角色=全部；否则取绑定账号的原子权限；无绑定=member 默认。scopes 再收敛工具集。
      const meta = unpackTokenName(t.name);
      let perms;
      if (t.role === 'admin') perms = new Set(ALL_PERMS);
      else if (meta.owner_id) { const ou = await getRow('wb_users', meta.owner_id); perms = effPerms(ou || { role: 'member', pwd_hash: '[]' }); }
      else perms = new Set(DEFAULT_MEMBER_PERMS);
      const scopes = meta.scopes.length ? new Set(meta.scopes) : null;
      return { ok: true, role: t.role, tokenId: t.id, tokenName: meta.label, ownerId: meta.owner_id, perms, scopes };
    }
  }
  return { code: 401, error: 'MCP Token 无效或已停用' };
}

// MCP 工具执行（已完成鉴权，auth={role,tokenName}）
async function callMcpTool(toolName, args, auth) {
  const def = MCP_TOOLS.find(t => t.name === toolName);
  if (!def) return { http: 400, body: { ok: false, error: '未知工具 ' + toolName } };
  const { _ent: ent, _act: act, _delete: isDel } = def;
  const actor = auth.tokenName || 'mcp';
  const actorRole = auth.role;
  // Token 名里带 owner_id，拿它反查账号。冲突判断、财务隔离都认账号 id，不认 Token 名。
  const userId = auth.ownerId || '';
  const actorUser = userId ? ((await getAll('wb_users')).find(x => x.id === userId) || null) : null;
  const userName = actorUser ? actorUser.name : actor;

  // —— 原子权限鲉权：工具→所需权限；Token scopes 二次收敛 ——
  const needPerm = TOOL_PERM[toolName];
  if (needPerm && !(auth.role === 'admin' || (auth.perms && auth.perms.has(needPerm)))) {
    return { http: 403, body: { ok: false, error: '无此操作权限（需授权：' + needPerm + '）' } };
  }
  if (auth.scopes && auth.scopes.size && !auth.scopes.has(toolName)) {
    return { http: 403, body: { ok: false, error: '该 Token 未授权此工具：' + toolName } };
  }

  // 审计回滚工具
  if (ent === 'mcp') {
    if (act === 'audit' || act === 'audit.list' || act === 'list') {
      const filters = [];
      if (args.tool) filters.push(['tool', 'eq.' + args.tool]);
      if (args.target_table) filters.push(['target_table', 'eq.' + args.target_table]);
      if (args.actor) filters.push(['actor', 'eq.' + args.actor]);
      const rows = await getAll('wb_mcp_audit', { filters, order: 'id.desc', limit: 200 });
      return { http: 200, body: { ok: true, data: rows } };
    }
    if (act === 'rollback') {
      const r = await doRollback(args.audit_id || args.id, actor, actorRole, auth.ownerId);
      return r;
    }
    return { http: 400, body: { ok: false, error: '未知 mcp 工具动作: ' + act } };
  }

  // 数据批量导入（CSV / JSON）
  if (ent === 'data') {
    if (act === 'import') {
      const table = args.table;
      if (!table || !COLS[table]) return { http: 400, body: { ok: false, error: '不支持的表，仅允许 wb_clients/wb_settlements/wb_projects/wb_tasks/wb_events' } };
      let rows = [];
      if (typeof args.csv === 'string' && args.csv.trim()) rows = parseCSV(args.csv);
      else if (Array.isArray(args.items)) rows = args.items;
      else if (Array.isArray(args.rows)) rows = args.rows;
      else return { http: 400, body: { ok: false, error: '需提供 csv 文本或 items/rows 数组' } };
      if (!rows.length) return { http: 400, body: { ok: false, error: '解析到 0 行有效数据' } };
      const created = [];
      for (const raw of rows) {
        const row = coerceRow(table, Object.assign({ id: genId(table) }, pick(table, raw)));
        if (table === 'wb_projects' && Array.isArray(row.members)) row.members = JSON.stringify(row.members);
        if (table === 'wb_tasks' && Array.isArray(row.tags)) row.tags = JSON.stringify(row.tags);
        created.push(await insertRow(table, row));
      }
      await writeAudit({ actor, actor_id: userId, actor_role: actorRole, tool: toolName, method: 'import', target_table: table, target_id: created.map(r => r.id).join(','), before_data: null, after_data: created, status: 'success' });
      await track(actor, 'MCP调用', toolName + ' 导入 ' + created.length + ' 条到 ' + table);
      return { http: 200, body: { ok: true, data: { count: created.length, rows: created.map(r => decodeRow(table, r)) } } };
    }
    return { http: 400, body: { ok: false, error: '未知 data 动作: ' + act } };
  }

  const table = MCP_ENTITY[ent];

  // —— 审批：低排位覆盖高排位的改动，由负责人裁决 ——
  if (toolName === 'approval.list' || toolName === 'approval.approve' || toolName === 'approval.reject') {
    if (toolName === 'approval.list') {
      const list = await getAll('wb_approvals', { order: 'created_at.desc' });
      const rows = (args && args.status) ? list.filter(x => x.status === args.status) : list;
      return { http: 200, body: { ok: true, data: rows.slice(0, 200) } };
    }
    if (actorRole !== 'admin') return { http: 403, body: { ok: false, error: '只有负责人能处理审批' } };
    const ap = await getRow('wb_approvals', args.id);
    if (!ap) return { http: 404, body: { ok: false, error: '这条审批不存在' } };
    if (ap.status !== 'pending') return { http: 400, body: { ok: false, error: '这条已经处理过了，当前状态 ' + ap.status } };
    const approve = toolName === 'approval.approve';
    if (approve) {
      const patch = JSON.parse(ap.proposed_data || '{}');
      const before = await getRow(ap.entity_table, ap.entity_id);
      if (ap.action === 'delete') await delRow(ap.entity_table, ap.entity_id);
      else await patchRow(ap.entity_table, ap.entity_id, patch);
      const after = await getRow(ap.entity_table, ap.entity_id);
      await recordVersion(ap.entity_table, ap.entity_id, ap.action || 'update', before, after,
        { id: userId, role: actorRole }, 'approval', Object.keys(patch), args.note || '');
    }
    await patchRow('wb_approvals', ap.id, { status: approve ? 'approved' : 'rejected', reviewer_id: userId, review_note: args.note || '', reviewed_at: new Date().toISOString() });
    await writeAudit({ actor, actor_id: userId, actor_role: actorRole, tool: toolName, method: approve ? 'approve' : 'reject', target_table: 'wb_approvals', target_id: ap.id, before_data: ap, after_data: { status: approve ? 'approved' : 'rejected' }, status: 'success' });
    await track(actor, 'MCP调用', toolName + ' ' + ap.id);
    return { http: 200, body: { ok: true, data: { id: ap.id, status: approve ? 'approved' : 'rejected', applied: approve } } };
  }
  const cols = COLS[table];

  // —— 创建前的必填校验：缺什么就直接说缺什么 ——
  if (act === 'create' || act === 'batch_create') {
    const items = act === 'batch_create' ? (args.items || []) : [args.fields || {}];
    if (!items.length) return { http: 400, body: { ok: false, error: '没收到要创建的内容：单条给 fields 对象，批量给 items 数组' } };
    const bad = items.map((it, i) => ({ i, miss: missingRequired(table, it) })).filter(x => x.miss.length);
    if (bad.length) {
      return {
        http: 400,
        body: {
          ok: false,
          error: '必填信息不全，补上这些再创建：' + bad.map(x => (items.length > 1 ? '第 ' + (x.i + 1) + ' 条缺 ' : '缺 ') + x.miss.join('、')).join('；'),
          missing: bad.map(x => ({ index: x.i, fields: x.miss })),
          required: (REQUIRED[table] || []).map(g => g.label),
        },
      };
    }
  }

  // —— 批量操作 ——
  if (act.startsWith('batch_')) {
    const kind = act.slice(6); // create / update / delete / move / toggle（权限已由 TOOL_PERM 鲉权）
    const serRow = row => { const r = Object.assign({}, row); if (ent === 'project' && Array.isArray(r.members)) r.members = JSON.stringify(r.members); if (ent === 'task' && Array.isArray(r.tags)) r.tags = JSON.stringify(r.tags); return r; };
    if (kind === 'create') {
      const items = Array.isArray(args.items) ? args.items : [];
      if (!items.length) return { http: 400, body: { ok: false, error: 'items 不能为空' } };
      const created = [];
      for (const it of items) {
        const id = ent.slice(0, 1) + '_' + uuid().slice(0, 8);
        const row = Object.assign({ id }, pick(table, it));
        if (ent === 'project' && it.client_id) row.client_id = it.client_id;
        created.push(await insertRow(table, serRow(row)));
      }
      await writeAudit({ actor, actor_id: userId, actor_role: actorRole, tool: toolName, method: 'batch_create', target_table: table, target_id: created.map(r => r.id).join(','), before_data: null, after_data: created, status: 'success' });
      await track(actor, 'MCP调用', toolName + ' 批量新增 ' + created.length + ' 条');
      return { http: 200, body: { ok: true, data: { count: created.length, rows: created.map(r => decodeRow(table, r)) } } };
    }
    if (kind === 'update' || kind === 'move' || kind === 'toggle') {
      let items = Array.isArray(args.items) ? args.items.slice() : [];
      const ids = Array.isArray(args.ids) ? args.ids : [];
      if (kind === 'move') items = ids.map(id => ({ id, lane: args.lane }));
      if (kind === 'toggle') items = ids.map(id => ({ id, done: args.done }));
      if (!items.length) return { http: 400, body: { ok: false, error: '缺少 items / ids' } };
      const before = [], after = [];
      for (const it of items) {
        if (!it || !it.id) continue;
        const old = await getRow(table, it.id); if (!old) continue;
        before.push(old);
        let patch = {};
        if (kind === 'update') patch = pick(table, it);
        else if (kind === 'move') patch = { lane: it.lane };
        else if (kind === 'toggle') patch = { done: it.done === undefined ? !old.done : !!it.done };
        await patchRow(table, it.id, patch);
        after.push(await getRow(table, it.id));
      }
      await writeAudit({ actor, actor_id: userId, actor_role: actorRole, tool: toolName, method: 'batch_' + kind, target_table: table, target_id: before.map(r => r.id).join(','), before_data: before, after_data: after, status: 'success' });
      await track(actor, 'MCP调用', toolName + ' 批量' + kind + ' ' + after.length + ' 条');
      return { http: 200, body: { ok: true, data: { count: after.length, rows: after.map(r => decodeRow(table, r)) } } };
    }
    if (kind === 'delete') {
      const ids = Array.isArray(args.ids) ? args.ids : (Array.isArray(args.items) ? args.items.map(x => x && x.id).filter(Boolean) : []);
      if (!ids.length) return { http: 400, body: { ok: false, error: 'ids 不能为空' } };
      const before = [];
      for (const id of ids) { const old = await getRow(table, id); if (old) { before.push(old); await delRow(table, id); } }
      await writeAudit({ actor, actor_id: userId, actor_role: actorRole, tool: toolName, method: 'batch_delete', target_table: table, target_id: ids.join(','), before_data: before, after_data: null, status: 'success' });
      await track(actor, 'MCP调用', toolName + ' 批量删除 ' + before.length + ' 条');
      return { http: 200, body: { ok: true, data: { count: before.length, deleted: ids } } };
    }
    return { http: 400, body: { ok: false, error: '未知批量动作: ' + kind } };
  }

  // 删除类权限已由顶部 TOOL_PERM 鲉权（拥有 *.delete 原子权限方可执行）

  if (act === 'list') {
    const filters = [];
    if (ent === 'settlement' && args.client_id) filters.push(['client_id', 'eq.' + args.client_id]);
    if (ent === 'project' && args.client_id) filters.push(['client_id', 'eq.' + args.client_id]);
    if (ent === 'task' && args.owner_id) filters.push(['owner_id', 'eq.' + args.owner_id]);
    const allowFin = actorRole === 'admin' || isFinance(actorUser);
    const rows = stripFinance(table, (await getAll(table, { filters, limit: 500 })).map(r => decodeRow(table, r)), allowFin);
    return { http: 200, body: { ok: true, data: rows } };
  }
  if (act === 'get') {
    const row = stripFinance(table, decodeRow(table, await getRow(table, args.id)), actorRole === 'admin' || isFinance(actorUser));
    if (!row) return { http: 404, body: { ok: false, error: '记录不存在' } };
    return { http: 200, body: { ok: true, data: row } };
  }

  // —— 写操作：先读 before，再写库，再审计，再埋点 ——
  const fields = pick(table, args.fields || {});
  if (act === 'create') {
    const id = ent.slice(0, 1) + '_' + uuid().slice(0, 8);
    const row = Object.assign({ id }, fields);
    if (ent === 'project' && args.client_id) row.client_id = args.client_id;
    if (ent === 'task' && Array.isArray(row.tags)) row.tags = JSON.stringify(row.tags);
    if (ent === 'project' && Array.isArray(row.members)) row.members = JSON.stringify(row.members);
    const created = await insertRow(table, row);
    await writeAudit({ actor, actor_id: userId, actor_role: actorRole, tool: toolName, method: 'create', target_table: table, target_id: created.id, before_data: null, after_data: created, status: 'success' });
    await track(actor, 'MCP调用', toolName + ' create ' + created.id);
    return { http: 200, body: { ok: true, data: decodeRow(table, created) } };
  }

  // update / delete / move / toggle / assign_client 需要已存在记录
  const before = await getRow(table, args.id);
  if (!before) return { http: 404, body: { ok: false, error: '记录不存在' } };

  if (act === 'delete') {
    await delRow(table, args.id);
    await writeAudit({ actor, actor_id: userId, actor_role: actorRole, tool: toolName, method: 'delete', target_table: table, target_id: args.id, before_data: before, after_data: null, status: 'success' });
    await track(actor, 'MCP调用', toolName + ' delete ' + args.id);
    return { http: 200, body: { ok: true, data: { id: args.id, deleted: true } } };
  }

  let patch = {};
  if (act === 'update') patch = fields;
  else if (act === 'move') patch = { lane: args.lane };
  else if (act === 'toggle') patch = { done: args.done === undefined ? !before.done : !!args.done };
  else if (act === 'assign_client') patch = { client_id: args.client_id };
  if (!Object.keys(patch).length) return { http: 400, body: { ok: false, error: 'no valid fields' } };
  if (ent === 'task' && Array.isArray(patch.tags)) patch.tags = JSON.stringify(patch.tags);
  // 低排位的人要覆盖高排位的人写的内容：不直接改，发审批给管理员
  const conflict = await conflictCheck(table, args.id, patch, userId, actorRole);
  if (conflict.blocked) {
    const ap = await insertRow('wb_approvals', {
      id: 'ap_' + uuid().slice(0, 8), entity_table: table, entity_id: args.id, action: act,
      fields: JSON.stringify(conflict.blockedFields), proposed_data: JSON.stringify(patch),
      before_data: before ? JSON.stringify(before) : '',
      requester_id: userId, requester_name: userName, requester_role: actorRole || '',
      blocked_by: conflict.blockedBy, status: 'pending',
    });
    await writeAudit({ actor, actor_id: userId, actor_role: actorRole, tool: toolName, method: act, target_table: table, target_id: args.id, before_data: before, after_data: null, status: 'blocked' });
    return {
      http: 200, needs_approval: true,
      body: {
        ok: false, needs_approval: true, approval_id: ap.id,
        blocked_fields: conflict.blockedFields, blocked_by: conflict.blockedBy,
        error: '这次要改的内容是 ' + conflict.blockedBy + ' 写的，你的优先级不够，已发审批给管理员。通过后才生效，现在库里没动。',
      },
    };
  }
  await patchRow(table, args.id, patch);
  const after = await getRow(table, args.id);
  await writeAudit({ actor, actor_id: userId, actor_role: actorRole, tool: toolName, method: act, target_table: table, target_id: args.id, before_data: before, after_data: after, status: 'success', evolution: args && args.evolution ? String(args.evolution) : '' });
  await track(actor, 'MCP调用', toolName + ' ' + act + ' ' + args.id);
  // 这条记录的改动历史一并回给调用方，agent 可以据此推断整个事件是怎么演进过来的
  const history = (await getAll('wb_versions', { order: 'created_at.desc' }))
    .filter(v => v.entity_table === table && v.entity_id === args.id).slice(0, 10)
    .map(v => ({ at: v.created_at, action: v.action, actor: v.actor_id, fields: v.fields || '', evolution: v.evolution || '' }));
  return { http: 200, body: { ok: true, data: decodeRow(table, after), history } };
}

// 回滚：before=null→删除；before 存在→恢复
async function doRollback(auditId, actor, actorRole, ownerId) {
  const audits = await sb('GET', 'wb_mcp_audit', { select: '*', filters: [['id', 'eq.' + String(auditId)]] });
  const a = audits[0];
  if (!a) return { http: 404, body: { ok: false, error: '审计记录不存在' } };
  if (a.status === 'rolled_back') return { http: 400, body: { ok: false, error: '该记录已回滚' } };
  const table = a.target_table, id = a.target_id;
  if (!table || !id) return { http: 400, body: { ok: false, error: '审计缺少目标，无法回滚' } };
  const before = a.before_data ? JSON.parse(a.before_data) : null;
  const after = a.after_data ? JSON.parse(a.after_data) : null;
  const serRestore = row => { const r = Object.assign({}, row); if (Array.isArray(r.members)) r.members = JSON.stringify(r.members); if (Array.isArray(r.tags)) r.tags = JSON.stringify(r.tags); return r; };
  if (Array.isArray(before) || Array.isArray(after)) {
    // 批量回滚
    if (before === null && Array.isArray(after)) {
      for (const row of after) { if (row && row.id) await delRow(table, row.id); }
    } else if (Array.isArray(before) && after === null) {
      for (const row of before) {
        const r = serRestore(row); const rid = r.id; delete r.created_at;
        const ex = await getRow(table, rid);
        if (ex) { const pp = Object.assign({}, r); delete pp.id; await patchRow(table, rid, pp); } else await insertRow(table, r);
      }
    } else if (Array.isArray(before)) {
      for (const row of before) {
        const r = serRestore(row); const rid = r.id; delete r.id; delete r.created_at;
        const ex = await getRow(table, rid);
        if (ex) await patchRow(table, rid, r); else await insertRow(table, Object.assign({ id: rid }, r));
      }
    }
  } else if (before === null) {
    // 原操作为新增 → 删除该记录
    await delRow(table, id);
  } else {
    const exists = await getRow(table, id);
    const restore = serRestore(before); delete restore.id; delete restore.created_at;
    if (exists) await patchRow(table, id, restore);
    else await insertRow(table, Object.assign({ id }, restore));
  }
  await sb('PATCH', 'wb_mcp_audit?id=eq.' + a.id, { body: { status: 'rolled_back', rolled_back_at: new Date().toISOString() }, prefer: 'return=minimal' });
  await writeAudit({ actor, actor_id: ownerId || '', actor_role: actorRole, tool: 'mcp.rollback', method: 'rollback', target_table: table, target_id: id, before_data: null, after_data: null, status: 'success', rollback_of: a.id });
  await track(actor, 'MCP回滚', 'rollback audit#' + a.id + ' on ' + table + '/' + id);
  return { http: 200, body: { ok: true, data: { rolled_back: a.id, table, id } } };
}

/* ============ bootstrap 组装 ============ */
async function buildBootstrap(me) {
  const admin = isAdmin(me);
  const [users, clients, projects, allTasks, events, settlements, taskFiles, taskComments, recentTracks] = await Promise.all([
    getAll('wb_users'), getAll('wb_clients'), getAll('wb_projects'),
    getAll('wb_tasks'), getAll('wb_events', { order: 'day.asc' }), getAll('wb_settlements'),
    getAll('wb_task_files', { order: 'id.asc' }), getAll('wb_task_comments', { order: 'id.asc' }),
    getAll('wb_tracking', { order: 'id.desc', limit: 600 }),
  ]);
  // 花名册：管理员额外拿到每个人的「有效原子权限」，这样在 MCP Token 编辑弹窗里
  // 能直接算出「绑定这个人之后，他能用哪些 MCP 工具」
  // 「在线」以前是账号表里一个没人更新的字段，等于永远固定。改成按真实操作流水推：
  // 最近 15 分钟内有过操作就算在线，同时把最后活跃时间一起给出去。
  const lastActive = {};
  (recentTracks || []).forEach(x => { if (x.user_id && !lastActive[x.user_id]) lastActive[x.user_id] = x.created_at || ''; });
  const isActive = id => { const t = lastActive[id]; return !!t && (Date.now() - new Date(t).getTime()) < 15 * 60000; };
  const members = users.map(u => Object.assign(
    { id: u.id, name: u.name, account: u.account, title: u.title, role: u.role, img: u.img, avatar_url: u.avatar_url || '', online: isActive(u.id), last_active: lastActive[u.id] || '', dingtalk_name: u.dingtalk_name || '', dingtalk_userid: u.dingtalk_userid || '', dingtalk_jobno: u.dingtalk_jobno || '' },
    admin ? { perms: Array.from(effPerms(u)) } : {}
  ));
  const tasks = admin ? allTasks : allTasks.filter(t => t.owner_id === me.id);
  const decodedTasks = tasks.map(t => decodeRow('wb_tasks', t));
  const kanbanCards = decodedTasks.filter(t => t.lane);
  const decodedProjects = stripFinance('wb_projects', projects.map(p => decodeRow('wb_projects', p)), isFinance(me));
  const myMessages = (await getAll('wb_messages', { order: 'created_at.asc' })).filter(m => m.user_id === me.id);

  // 回款概览（由结算实时聚合）
  let pending = 0, received = 0, overdueSettle = 0, signedClients = 0;
  settlements.forEach(s => {
    const amt = Number(s.amount || 0), rec = Number(s.received || 0);
    received += rec;
    if (['待回款', '部分回款', '逾期'].includes(s.status)) pending += (amt - rec);
    if (s.status === '逾期') overdueSettle++;
  });
  clients.forEach(c => { if (c.status === '签约') signedClients++; });

  // 成员负载：拿「未完成任务数」和团队平均水平比，50% 就是平均水平，100% 是两倍。
  // 以前那个 open*12+30 是拍出来的，没活干的人也显示 30%，看不出差别。
  const openCount = mid => allTasks.filter(t => t.owner_id === mid && !t.done).length;
  const avgOpen = members.length ? members.reduce((a, m) => a + openCount(m.id), 0) / members.length : 0;
  const load = members.map(m => {
    const own = allTasks.filter(t => t.owner_id === m.id);
    const open = own.filter(t => !t.done).length;
    const late = own.filter(t => !t.done && t.overdue).length;
    const pct = avgOpen > 0 ? Math.min(100, Math.round(((open + late) / (avgOpen * 2)) * 100)) : 0;
    return { id: m.id, name: m.name, img: m.img, title: m.title, online: isActive(m.id), last_active: lastActive[m.id] || '', tasks: own.length, open, late, load: pct };
  });

  const notDone = decodedTasks.filter(t => !t.done);
  const overdue = notDone.filter(t => t.overdue);
  const mineAll = decodedTasks.filter(t => t.owner_id === me.id);
  const myOpen = mineAll.filter(t => !t.done).length;
  const myOverdue = mineAll.filter(t => !t.done && t.overdue).length;
  // 总览统计全部从库里现算。任务 / 客户 / 项目 / 结算有据可查的如实算；
  // 求助数与回复速度那几个指标目前没有任何数据来源，如实显示 0 和「—」，不再拿写死的数字充数。
  const dayCounts = {};
  decodedTasks.forEach(t => { const d = String(t.due_date || '').slice(0, 10); if (d) dayCounts[d] = (dayCounts[d] || 0) + 1; });
  const dayKeys = Object.keys(dayCounts).sort();
  const weekCounts = {};
  const base = dayKeys.length ? new Date(dayKeys[0] + 'T00:00:00Z').getTime() : 0;
  if (dayKeys.length) {
    decodedTasks.forEach(t => {
      const d = String(t.due_date || '').slice(0, 10); if (!d) return;
      const wk = Math.floor((new Date(d + 'T00:00:00Z').getTime() - base) / (7 * 86400000));
      weekCounts[wk] = (weekCounts[wk] || 0) + 1;
    });
  }
  const weekKeys = Object.keys(weekCounts).map(Number).sort((a, b) => a - b).slice(0, 8);
  const weekBars = weekKeys.map(k => weekCounts[k]);
  const weekLabels = weekKeys.map(k => { const d = new Date(base + k * 7 * 86400000); return (d.getUTCMonth() + 1) + '/' + d.getUTCDate(); });
  // 最后一周比上一周多多少，拿真数算，不再写死「+17.2%」
  const weekDelta = weekBars.length >= 2 && weekBars[weekBars.length - 2] > 0
    ? Math.round(((weekBars[weekBars.length - 1] - weekBars[weekBars.length - 2]) / weekBars[weekBars.length - 2]) * 100)
    : 0;

  // 今日动态流：直接取操作流水。能对上具体任务/项目/客户的就带上跳转，对不上的只留文字。
  const tracks = await getAll('wb_tracking', { order: 'id.desc', limit: 120 });
  const findGo = raw => {
    const s = String(raw || '');
    const t = decodedTasks.find(x => x.id === s || x.title === s);
    if (t) return { kind: 'task', id: t.id, label: t.title };
    const p = decodedProjects.find(x => x.id === s || x.name === s);
    if (p) return { kind: 'project', id: p.id, label: p.name };
    const c = clients.find(x => x.id === s || x.name === s);
    if (c) return { kind: 'client', id: c.id, label: c.name };
    return null;
  };
  // 只留挂在真实账号上的操作；Token 名之类的行不算「谁做了什么」，混进来会显示成「某人」
  const userIdSet = {}; (members || []).forEach(m => { userIdSet[m.id] = true; });
  const feed = tracks.filter(x => x.user_id && userIdSet[x.user_id]).slice(0, 8).map(x => ({
    uid: x.user_id, verb: x.event, obj: x.detail || '', time: x.created_at || '', go: findGo(x.detail),
  }));

  // 站内提醒：全部由真实状态推出来，不编。
  // 任务指派提醒 = 分给我的、还没做完的；逾期预警 = 我的超期任务；
  // 每日站会摘要 = 今天到期的 + 昨天做完的。发哪几类由用户在设置里勾。
  const todayStr = new Date().toISOString().slice(0, 10);
  const yestStr = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const notifs = [];
  mineAll.filter(t => !t.done).slice(0, 8).forEach(t => notifs.push({ kind: 'assign', text: '「' + t.title + '」分给你了，还没做完', id: t.id, time: t.due || '' }));
  // 逾期预警：负责人看全团队的，普通成员只看自己的
  const scoped = admin ? decodedTasks : mineAll;
  scoped.filter(t => !t.done && t.overdue).slice(0, 8).forEach(t => notifs.push({ kind: 'overdue', text: '「' + t.title + '」已经逾期' + (admin ? '（' + ((members.find(x => x.id === t.owner_id) || {}).name || '未指派') + '）' : ''), id: t.id, time: t.due || '' }));
  decodedTasks.filter(t => String(t.due_date || '').slice(0, 10) === todayStr).slice(0, 6).forEach(t => notifs.push({ kind: 'standup', text: '「' + t.title + '」今天到期', id: t.id, time: t.due || '' }));
  decodedTasks.filter(t => t.done && String(t.due_date || '').slice(0, 10) === yestStr).slice(0, 6).forEach(t => notifs.push({ kind: 'standup', text: '「' + t.title + '」昨天到期并完成了', id: t.id, time: '' }));

  const metrics = Object.assign({}, TEAM_METRICS, {
    tasksTotal: decodedTasks.length,
    tasksDone: decodedTasks.filter(t => t.done).length,
    weekGoal: notDone.length,
    overdueCount: overdue.length,
    doneSeries: dayKeys.slice(0, 12).map(d => dayCounts[d]),
    weekBars, weekLabels, weekDelta, feed, notifs,
    helps: 0, helpReplied: [], helpPending: [],
    // 协作次数 = 发起人和执行人不是同一个人、且已经完成的任务数。
    // 按时交付率 = 按时完成（没逾期）的任务数 ÷ 总任务数。这两个都从任务表直接算。
    collab: decodedTasks.filter(t => t.done && t.creator_id && t.creator_id !== t.owner_id).length,
    onTime: decodedTasks.length ? Math.round((decodedTasks.filter(t => t.done && !t.overdue).length / decodedTasks.length) * 100) + '%' : '—',
    replySpeed: '—', avgSpeed: '—',
    signedClients, pendingAmount: pending, receivedAmount: received, overdueSettle,
    greeting: admin
      ? '共 ' + decodedTasks.length + ' 项任务，' + notDone.length + ' 项待推进，' + overdue.length + ' 项已逾期'
      : ('你有 ' + myOpen + ' 项任务待推进，' + myOverdue + ' 项已逾期'),
    myOpen, myOverdue, load,
  });
  // 里程碑取各项目的截止日，提醒取逾期未完成的任务 —— 都是库里真有的东西
  const milestonesReal = (decodedProjects || []).filter(p => p.deadline).map(p => ({ day: Number(String(p.deadline).slice(8, 10)) || 0, title: p.name, color: 'orange' }));
  const notificationsReal = overdue.slice(0, 5).map(t => ({ id: t.id, text: t.title + ' 已逾期', time: String(t.due || ''), type: 'overdue' }));

  const has = k => me.role === 'admin' || (me.perms && me.perms.has(k));
  const permsArr = me.role === 'admin' ? ALL_PERMS.slice() : Array.from(me.perms || []);

  // 我的 MCP 接入信息：只暴露该员工自己那把自助 Token 的元数据（不含哈希、不含明文）
  let selfToken = null;
  try {
    const toks = await getAll('wb_mcp_tokens', { order: 'created_at.desc' });
    const mine = toks.find(t => { const mt = unpackTokenName(t.name); return mt.owner_id === me.id && mt.label.startsWith(SELF_TOKEN_PREFIX); });
    if (mine) selfToken = { id: mine.id, active: !!mine.active, created_at: mine.created_at || null, last_used_at: mine.last_used_at || null, token: decToken(mine.token_enc) || '' };
  } catch (e) { /* 读不到就当没有，不影响页面其它部分 */ }

  const out = {
    me: { id: me.id, name: me.name, account: me.account, title: me.title, role: me.role, img: me.img, avatar_url: (users.find(u => u.id === me.id) || {}).avatar_url || '', perms: permsArr },
    perms: permsArr,
    allowed_views: VIEW_KEYS.filter(v => v === 'settings' || v === 'mcp' || has(v)),
    mcp: {
      role: me.role,
      permCount: permsArr.length,
      selfToken,
      defaultMemberPerms: DEFAULT_MEMBER_PERMS,
      tools: MCP_TOOLS.map(t => {
        const need = TOOL_PERM[t.name] || '';
        return { name: t.name, desc: t.description, need, allowed: me.role === 'admin' || !need || me.perms.has(need) };
      }),
    },
    members, clients, projects: decodedProjects, tasks: decodedTasks, kanbanCards,
    events, milestones: milestonesReal, messages: myMessages, docs: DOCS, metrics,
    settlements: stripFinance('wb_settlements', settlements, isFinance(me)),
    taskFiles, taskComments,
    notifications: notificationsReal,
  };
  if (has('mcp.token.manage') || has('mcp.audit.view')) {
    const users2 = await getAll('wb_users'); const un = {}; users2.forEach(x => { un[x.id] = x.name; });
    if (has('mcp.audit.view')) out.mcpAudits = await getAll('wb_mcp_audit', { order: 'id.desc', limit: 100 });
    if (has('mcp.token.manage')) {
      const tokens = await getAll('wb_mcp_tokens', { order: 'created_at.desc' });
      out.mcpTokens = tokens.map(t => { const mt = unpackTokenName(t.name); return { id: t.id, name: mt.label, role: t.role, active: t.active, owner_id: mt.owner_id, owner_name: un[mt.owner_id] || '', scopes: mt.scopes, last_used_at: t.last_used_at, created_at: t.created_at }; });
    }
  }
  return out;
}

/* ============ admin stats ============ */
async function adminStats() {
  const [tracks, users] = await Promise.all([getAll('wb_tracking', { order: 'id.desc', limit: 2000 }), getAll('wb_users')]);
  const heatMap = {};
  tracks.forEach(t => { heatMap[t.event] = (heatMap[t.event] || 0) + 1; });
  const heat = Object.entries(heatMap).map(([event, count]) => ({ event, count })).sort((a, b) => b.count - a.count);
  const daily = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400e3);
    const key = d.toISOString().slice(0, 10);
    const count = tracks.filter(t => (t.created_at || '').slice(0, 10) === key).length;
    daily.push({ day: key.slice(5), count });
  }
  const uname = {}; users.forEach(u => { uname[u.id] = u; });
  const recent = tracks.slice(0, 40).map(t => ({
    id: t.id, event: t.event, detail: t.detail, created_at: t.created_at,
    user_id: t.user_id, name: (uname[t.user_id] && uname[t.user_id].name) || t.user_id || '系统',
    img: uname[t.user_id] ? uname[t.user_id].img : 1,
    avatar_url: (uname[t.user_id] && uname[t.user_id].avatar_url) || '',
  }));
  const activeUsers = new Set(tracks.map(t => t.user_id).filter(Boolean)).size;
  return { heat, daily, recent, totalEvents: tracks.length, activeUsers, coveredFeatures: heat.length, activeDays: daily.filter(d => d.count > 0).length };
}

/* ============ 钉钉登录：换码 → 认人 → 建会话 ============ */
// 两条入口共用：
//   ① 授权码回调（GET /auth/dingtalk/callback?authCode=…，来自 login.dingtalk.com 的 302）
//   ② 前端在钉钉容器内拿到 code 后 POST 回来（走同一个换码逻辑）
// 每个分支都写 traceLogin，钉钉返回的原始错误码也一并落库——以前这里只回一个笼统的
// ?ding=tokenfail 且不留痕，出问题时等于完全没有线索。
const LOGIN_STEPS = ['页面打开', '点击钉钉登录', '准备跳转', '在钉钉内打开', '超时未返回'];
const DING_TIMEOUT = 12000;

// 钉钉企业内部应用自己的 access_token。只要「基本权限」就能拿到，
// 不像 users/me 那样要 Contact.User.Read。有效期 2 小时，进程内缓存到快过期为止。
let _dingAppTk = { token: '', exp: 0 };
async function dingAppToken() {
  if (_dingAppTk.token && Date.now() < _dingAppTk.exp - 60000) return _dingAppTk.token;
  const r = await fetch('https://oapi.dingtalk.com/gettoken?appkey=' + DING_CLIENT_ID + '&appsecret=' + encodeURIComponent(DING_CLIENT_SECRET), { signal: AbortSignal.timeout(DING_TIMEOUT) });
  const j = (await r.json()) || {};
  if (!j.access_token) throw new Error('gettoken ' + (j.errcode || '') + ' ' + (j.errmsg || ''));
  _dingAppTk = { token: j.access_token, exp: Date.now() + (j.expires_in || 7200) * 1000 };
  return _dingAppTk.token;
}

// 「通过免登码获取用户信息」（钉钉文档 obtain-the-userid-of-a-user-by-using-the-log-free）：
// 用应用令牌 + 授权码换 userid / unionid / 姓名，权限要求只有「基本权限」。
// 这条路不经过 Contact.User.Read，所以那个权限点没生效时照样能认出人。
async function dingSilentUser(code) {
  try {
    const at = await dingAppToken();
    const r = await fetch('https://oapi.dingtalk.com/topapi/v2/user/getuserinfo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
      body: 'access_token=' + encodeURIComponent(at) + '&code=' + encodeURIComponent(code),
      signal: AbortSignal.timeout(DING_TIMEOUT),
    });
    const j = (await r.json()) || {};
    return { status: r.status, errcode: j.errcode || 0, errmsg: j.errmsg || '', result: j.result || null, raw: JSON.stringify(j).slice(0, 600) };
  } catch (e) { return { status: 0, errcode: -1, errmsg: 'fetch:' + e.message, result: null, raw: '' }; }
}

async function dingLogin(req, res, code, via, setCookie) {
  const redir = loc => { res.writeHead(302, { Location: loc }); res.end(); };
  const t0 = Date.now();
  if (!code) { await traceLogin('回调·未拿到code', req, { via }); return redir('/login?ding=nocode'); }

  // ① 授权码换用户令牌。钉钉的 code 是一次性的，网页 OAuth 的 code 只认这个接口 ——
  //    必须先走这里，拿去调别的接口会把 code 白白烧掉，后面就换不到令牌了。
  let tj = {};
  try {
    const tr = await fetch('https://api.dingtalk.com/v1.0/oauth2/userAccessToken', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: DING_CLIENT_ID, clientSecret: DING_CLIENT_SECRET, code, grantType: 'authorization_code' }),
      signal: AbortSignal.timeout(DING_TIMEOUT),
    });
    tj = (await tr.json()) || {};
  } catch (e) {
    await traceLogin('回调·换令牌异常', req, { via, err: e.message, ms: Date.now() - t0 });
    return redir('/login?ding=error');
  }
  const tkFail = !tj.accessToken;
  if (tkFail) {
    await traceLogin('回调·换令牌失败', req, {
      via, dingCode: tj.code || tj.errorCode || '', dingMsg: tj.message || tj.errorMsg || '', ms: Date.now() - t0,
    });
  }

  // ② 取用户信息。钉钉拒绝时会回 accessdenieddetail.requiredScopes，
  //    直接点名缺哪个权限点 —— 这个必须记下来，否则现场只剩「没权限」三个字，只能瞎猜。
  let info = {}, meStatus = 0, meErr = null, needScopes = '', meRaw = '';
  if (!tj.accessToken) meErr = '换不到用户令牌，跳过 users/me，用免登码那路的身份';
  else try {
    const ir = await fetch('https://api.dingtalk.com/v1.0/contact/users/me', { headers: { 'x-acs-dingtalk-access-token': tj.accessToken }, signal: AbortSignal.timeout(DING_TIMEOUT) });
    meStatus = ir.status;
    const raw = await ir.text(); meRaw = raw.slice(0, 600);
    const j = JSON.parse(raw) || {};
    if (j.code || j.errorCode) {
      meErr = (j.code || j.errorCode) + ': ' + (j.message || j.errorMsg || '');
      const need = j.accessdenieddetail && j.accessdenieddetail.requiredScopes;
      if (Array.isArray(need) && need.length) { needScopes = need.join(','); meErr += ' · 缺权限点 ' + needScopes; }
    } else info = j;
  } catch (e) { meErr = 'fetch:' + e.message; }

  // ③ 兜底：免登码换用户信息。它要的是钉钉客户端里 dd.getAuthCode 发的码，
  //    网页 OAuth 的 code 它不认（回 40078 nonexistent temp auth code），而 code 又是一次性的，
  //    所以放在最后、且只在前面什么都没拿到时才试它。钉钉容器内免登的 code 走这里正好。
  const needSilent = !info.unionId && !info.openId && !info.nick && !tj.openId;
  const sl = needSilent ? await dingSilentUser(code) : { status: 0, errcode: 0, errmsg: '跳过（已拿到身份）', result: null, raw: '' };
  const slRes = sl.result || {};
  const silentId = sl.result ? {
    unionId: slRes.unionid || slRes.associated_unionid || null,
    nick: slRes.name || null,
    userid: slRes.userid || null,
  } : null;
  if (needSilent) {
    await traceLogin('回调·免登码取身份', req, {
      via, ok: silentId ? 1 : 0, errcode: sl.errcode, errmsg: sl.errmsg,
      nick: (silentId && silentId.nick) || '', userid: (silentId && silentId.userid) || '',
      unionId: shortId(silentId && silentId.unionId), ms: Date.now() - t0,
    });
  }

  // 头像：钉钉 users/me 返回 avatarUrl（不同版本也可能是 avatar），存下来给前端显示
  const avatarUrl = info.avatarUrl || info.avatar || null;
  // 身份取两路的并集。users/me 信息更全（手机号、头像）但受权限点限制；
  // 免登码那路只有姓名和 unionId，好处是不看权限点。谁先有值用谁，缺的从另一路补。
  const identity = {
    unionId: info.unionId || (silentId && silentId.unionId) || null,
    openId: info.openId || tj.openId || null,
    nick: info.nick || (silentId && silentId.nick) || null,
    mobile: info.mobile || null,
    avatarUrl,
    userid: (silentId && silentId.userid) || null,
  };
  // 这次登录属于哪个组织，全记下来。钉钉把组织放在哪个字段里说不准，
  // 所以几个候选一起看 —— 不然下次还是只能靠猜。
  const org = {
    corpId: info.corpId || tj.corpId || null,
    orgId: info.orgId || null,
    tenantId: info.tenantId || null,
    belongUnitId: info.belongUnitId || null,
    orgName: info.orgName || info.corpName || null,
  };
  try { await track(null, '钉钉登录诊断', JSON.stringify({
    meStatus, meErr, needScopes,
    meKeys: Object.keys(info), meRaw,
    silent: { ok: silentId ? 1 : 0, errcode: sl.errcode, errmsg: sl.errmsg, keys: Object.keys(slRes), raw: sl.raw },
    tjKeys: Object.keys(tj), tjOpenId: tj.openId || null, corpId: tj.corpId || null,
    org, identity,
  })); } catch (e) {}
  await traceLogin('回调·已换到令牌', req, {
    via, meStatus, meErr: meErr || '', need: needScopes, unionId: shortId(identity.unionId), openId: shortId(identity.openId),
    nick: identity.nick || '', corpId: tj.corpId || '', ms: Date.now() - t0,
  });
  if (!identity.openId && !identity.unionId && !identity.nick) {
    return redir(tkFail ? '/login?ding=tokenfail' : '/login?ding=infofail' + (needScopes ? '&need=' + encodeURIComponent(needScopes) : ''));
  }

  // ③ 认人 / 建会话
  try {
    const found = await findUserByDing(identity);
    if (found.u) {
      const usr = found.u;
      const patch = {};
      if (!found.exact) {
        if (identity.unionId && !usr.dingtalk_unionid) patch.dingtalk_unionid = identity.unionId;
        if (identity.openId && !usr.dingtalk_openid) patch.dingtalk_openid = identity.openId;
        if (identity.mobile && !usr.dingtalk_mobile) patch.dingtalk_mobile = identity.mobile;
      }
      // 头像每次登录都刷新（钉钉改过头像会自动跟上）
      if (avatarUrl && usr.avatar_url !== avatarUrl) patch.avatar_url = avatarUrl;
      if (Object.keys(patch).length) { try { await patchRow('wb_users', usr.id, patch); } catch (e) {} }
      setCookie({ uid: usr.id, account: usr.account, name: usr.name, role: usr.role, title: usr.title, img: usr.img });
      await track(usr.id, '登录', usr.name + ' 钉钉OAuth免登');
      await traceLogin('登录成功·已匹配账号', req, { via, user: usr.id + ' ' + usr.name, ms: Date.now() - t0 });
      return redir('/');
    }
    // 未匹配：拿到 openId/unionId 则进入首次自助绑定
    if (identity.openId || identity.unionId) {
      const pending = sign({ uni: identity.unionId || '', oid: identity.openId || '', nick: identity.nick || '', mob: identity.mobile || '', av: avatarUrl || '', exp: Date.now() + 10 * 60e3 });
      res.setHeader('Set-Cookie', `${COOKIE_DT}=${encodeURIComponent(pending)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`);
      await traceLogin('首次登录·进入绑定', req, { via, nick: identity.nick || '', ms: Date.now() - t0 });
      return redir('/login?bind=1&nick=' + encodeURIComponent(identity.nick || ''));
    }
    await traceLogin('未匹配到成员账号', req, { via, nick: identity.nick || '', ms: Date.now() - t0 });
    return redir('/login?ding=nomatch&nick=' + encodeURIComponent(identity.nick || ''));
  } catch (e) {
    await traceLogin('回调·认人阶段异常', req, { via, err: e.message, ms: Date.now() - t0 });
    return redir('/login?ding=error');
  }
}

/* ============ HTTP 服务器 ============ */
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  const cookies = {}; (req.headers.cookie || '').split(/;\s*/).forEach(kv => { const i = kv.indexOf('='); if (i > 0) cookies[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1)); });
  const sess = verify(cookies[COOKIE]);
  const me = sess ? { id: sess.uid, account: sess.account, name: sess.name, role: sess.role, title: sess.title, img: sess.img } : null;
  const setCookie = payload => res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(sign(Object.assign({}, payload, { exp: Date.now() + TTL })))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${TTL / 1000}`);

  try {
    /* ---- 静态资源 ---- */
    if (req.method === 'GET' && !p.startsWith('/api/') && !p.startsWith('/auth/') && p !== '/mcp') {
      const file = (p === '/' || p === '/login') ? 'index.html' : p.replace(/^\//, '');
      const fp = path.join(__dirname, 'public', file);
      if (fp.startsWith(path.join(__dirname, 'public')) && fs.existsSync(fp) && fs.statSync(fp).isFile()) {
        const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' }[path.extname(fp)] || 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': mime }); res.end(fs.readFileSync(fp)); return;
      }
      if (p === '/' || !path.extname(p)) { res.writeHead(302, { Location: '/login' }); res.end(); return; }
      res.writeHead(404); res.end('not found'); return;
    }

    /* ---- 认证（仅钉钉 OAuth 免登；账号由管理员在后台添加，无密码/注册/演示入口）---- */
    if (p === '/auth/logout' && req.method === 'POST') { if (me) await track(me.id, '退出', me.name + ' 退出'); res.setHeader('Set-Cookie', COOKIE + '=; Path=/; Max-Age=0'); return ok(res, true); }
    if (p === '/auth/me') {
      if (!me) return bad(res, 401, 'unauthorized');
      // 会话 Cookie 里没有头像字段（Cookie 要尽量小），所以这里补查一次库，
      // 否则「账号设置」页拿到的 WB.me 没有 avatar_url，头像就退回占位图了
      let av = '';
      try { const row = await getRow('wb_users', me.id); av = (row && row.avatar_url) || ''; } catch (e) { /* 查不到就用空 */ }
      return ok(res, { user: Object.assign({}, me, { avatar_url: av }) });
    }

    // 绑定候选：仅返回「未绑定 且 钉钉昵称与登记信息一致」的账号（双重收敛，防越权认领）
    if (p === '/auth/dingtalk/roster' && req.method === 'GET') {
      const pend = verify(cookies[COOKIE_DT]);
      const nick = (pend && pend.nick) ? String(pend.nick).trim() : '';
      const users = await getAll('wb_users');
      const free = users.filter(u => !u.dingtalk_openid && !u.dingtalk_unionid);
      const cand = nick ? free.filter(u => nickMatchesAccount(nick, u)) : [];
      return ok(res, { nick, needAdmin: !nick || cand.length === 0, candidates: cand.map(u => ({ id: u.id, name: u.name, title: u.title, img: u.img, avatar_url: u.avatar_url || '', role: u.role, dingtalk_name: u.dingtalk_name || '' })) });
    }

    // ---- 真·钉钉 OAuth 免登（授权码模式）----
    if (p === '/auth/dingtalk/oauth' && req.method === 'GET') {
      if (!DING_CLIENT_ID || !DING_CLIENT_SECRET) { await traceLogin('发起授权·未配置凭证', req); res.writeHead(302, { Location: '/login?ding=notconfigured' }); res.end(); return; }
      const proto = req.headers['x-forwarded-proto'] || (req.socket && req.socket.encrypted ? 'https' : 'http');
      const origin = proto + '://' + (req.headers['x-forwarded-host'] || req.headers.host || '');
      const cb = origin + '/auth/dingtalk/callback';
      const state = crypto.randomBytes(8).toString('hex');
      // 去掉 prompt=consent：它只是强制多走一次授权确认页，对免登没有意义，却多一个可以卡住的环节。
      // 加上 exclusiveLogin + exclusiveCorpId：把登录锁死在「未来领域」组织，避免用户落在别的组织换到无效令牌。
      // 钉钉登录页分两种模式：exclusive 是「企业账号登录」，普通模式是「手机/邮箱账号」。
      // 传 exclusiveLogin + exclusiveCorpId 会把页面切成前者，用个人手机号注册的钉钉账号
      // 就会被「请用所属组织的账号进行登录」挡掉，而且这种拒绝不产生回调，我们这边什么都看不到。
      // 我们用个人账号登录，所以默认不锁；只有显式给 ?lock=1 才按企业账号锁定。
      const lockOn = u.searchParams.get('lock') === '1';
      const lock = lockOn ? '&exclusiveLogin=true&exclusiveCorpId=' + encodeURIComponent(DING_CORP_ID) : '';
      // scope 带上 Contact.User.Read：钉钉把 API 权限点也挂在令牌的 scope 上，只要 openid
      // 的话令牌里就没这个权限点。prompt=consent 强制弹一次授权确认页，让本人把「读取个人信息」
      // 真正同意下来 —— 个人信息是敏感权限，不弹确认页往往是没被同意的状态：
      // 应用创建者默认全放行，普通成员要走这一步，所以会出现创建者能过、成员过不了。
      // 两个都留口子，现场可以试别的组合：?scope=...  ?prompt=...
      const scope = (u.searchParams.get('scope') || 'openid Contact.User.Read').trim() || 'openid';
      const prompt = (u.searchParams.get('prompt') || 'consent').trim();
      const url = DING_AUTH_URL + '?redirect_uri=' + encodeURIComponent(cb) + '&response_type=code&client_id=' + encodeURIComponent(DING_CLIENT_ID) + '&scope=' + encodeURIComponent(scope) + '&state=' + state + lock + (prompt ? '&prompt=' + encodeURIComponent(prompt) : '');
      await traceLogin('发起授权', req, { cb, corp: lockOn ? DING_CORP_ID.slice(0, 10) : '未锁定', scope, prompt });
      res.writeHead(302, { Location: url }); res.end(); return;
    }
    if (p === '/auth/dingtalk/callback' && req.method === 'GET') {
      return dingLogin(req, res, u.searchParams.get('authCode') || u.searchParams.get('code'), 'oauth', setCookie);
    }
    // 钉钉容器内免登 / 部分「钉钉内免登」配置会把 authCode 直接挂到首页地址上：
    // 前端拿到后 POST 回来，与 OAuth 回调共用同一套换码逻辑（GET 走 302 太脆弱，这里用表单 POST）。
    if (p === '/auth/dingtalk/callback' && req.method === 'POST') {
      const raw = await readRawBody(req);
      let code = '';
      try { const j = JSON.parse(raw); code = j.authCode || j.code || ''; }
      catch (e) { const q = new URLSearchParams(raw); code = q.get('authCode') || q.get('code') || ''; }
      return dingLogin(req, res, code, 'jsapi', setCookie);
    }
    // 登录页埋点：公开端点，只接受固定 step 白名单，避免变成任意写入接口
    if (p === '/auth/dingtalk/beacon' && req.method === 'POST') {
      const b = await readBody(req);
      const step = String(b.step || '');
      if (LOGIN_STEPS.indexOf(step) >= 0) await traceLogin('前端·' + step, req, { note: String(b.note || '').slice(0, 160) });
      return ok(res, true);
    }
    // 登录页需要 clientId（它本来就明文出现在授权 URL 里，不是机密）
    if (p === '/auth/dingtalk/config' && req.method === 'GET') {
      return ok(res, { clientId: DING_CLIENT_ID, configured: !!(DING_CLIENT_ID && DING_CLIENT_SECRET) });
    }
    if (p === '/auth/dingtalk/bind' && req.method === 'POST') {
      const { user_id } = await readBody(req);
      const pend = verify(cookies[COOKIE_DT]);
      if (!pend || !(pend.uni || pend.oid)) { await traceLogin('绑定被拒·待绑定会话过期', req, { user: user_id || '' }); return bad(res, 400, '钉钉绑定会话已过期，请重新扫码登录'); }
      const usr = await getRow('wb_users', user_id);
      if (!usr) return bad(res, 404, '账号不存在');
      if (usr.dingtalk_openid || usr.dingtalk_unionid) return bad(res, 409, '该账号已被绑定，如需换绑请联系管理员先解绑');
      // 一致性核验：本人钉钉昵称必须与该账号登记信息（花名/钉钉姓名）一致
      const bnick = (pend.nick || '').trim();
      if (!bnick) return bad(res, 403, '无法获取你的钉钉昵称，无法核验身份，请联系管理员核对花名册');
      if (!nickMatchesAccount(bnick, usr)) {
        await traceLogin('绑定被拒·昵称不一致', req, { dingNick: bnick, account: usr.id + ' ' + (usr.dingtalk_name || usr.name) });
        return bad(res, 403, '你的钉钉身份（' + bnick + '）与所选账号「' + (usr.dingtalk_name || usr.name) + '」登记信息不一致，禁止绑定，请联系管理员核对');
      }
      const patch = {};
      if (pend.uni) patch.dingtalk_unionid = pend.uni;
      if (pend.oid) patch.dingtalk_openid = pend.oid;
      if (pend.mob) patch.dingtalk_mobile = pend.mob;
      if (pend.nick && !usr.dingtalk_name) patch.dingtalk_name = pend.nick;
      if (pend.av) patch.avatar_url = pend.av;
      try { await patchRow('wb_users', user_id, patch); } catch (e) {}
      res.setHeader('Set-Cookie', [
        `${COOKIE}=${encodeURIComponent(sign({ uid: usr.id, account: usr.account, name: usr.name, role: usr.role, title: usr.title, img: usr.img, exp: Date.now() + TTL }))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${TTL / 1000}`,
        `${COOKIE_DT}=; Path=/; Max-Age=0`,
      ]);
      await track(usr.id, '登录', usr.name + ' 钉钉OAuth绑定登录');
      await traceLogin('绑定成功', req, { user: usr.id + ' ' + usr.name, dingNick: bnick });
      return ok(res, { id: usr.id, name: usr.name, role: usr.role, bound: true });
    }

    /* ---- MCP JSON-RPC 端点 ---- */
    // 实现的是 MCP Streamable HTTP：客户端 POST JSON-RPC，服务端回 application/json。
    if (p === '/mcp' && req.method === 'POST') {
      const auth = await authMcp(req);
      if (!auth.ok) return json(res, auth.code, { ok: false, error: auth.error });
      const body = await readBody(req);
      const rpc = (result, errObj) => json(res, errObj ? (errObj.http || 200) : 200, errObj ? errObj.body : { jsonrpc: '2.0', id: body.id == null ? null : body.id, result });

      // ① JSON-RPC 通知：没有 id，或 method 以 notifications/ 开头 —— 规范要求回 202 + 空 body。
      //    MCP 握手是两段：initialize（请求/响应）之后，客户端必须再发一条
      //    notifications/initialized 通知，这一步回了 4xx 客户端就会判定上游失败并把 server 拉黑
      //    （千问办公实测踩到过：报 "Streamable HTTP error: ... 未知 method: notifications/initialized"）。
      const isNotification = body.id === undefined || body.id === null ||
        (typeof body.method === 'string' && body.method.indexOf('notifications/') === 0);
      if (isNotification) { res.writeHead(202); res.end(); return; }

      if (body.method === 'initialize') {
        return rpc({ protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'project-workbench-mcp', version: '1.0.0' }, role: auth.role });
      }
      if (body.method === 'ping') return rpc({});
      if (body.method === 'tools/list') {
        return rpc({ tools: MCP_TOOLS.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) });
      }
      if (body.method === 'tools/call') {
        const name = body.params && body.params.name;
        const args = (body.params && body.params.arguments) || {};
        const r = await callMcpTool(name, args, auth);
        if (!r.body.ok) return json(res, r.http, r.body);
        // MCP 规范：structuredContent 必须是对象（Record<string,unknown>），**数组不合法**。
        // 官方 SDK（@modelcontextprotocol/client）会做 schema 校验，列表类工具直接返回数组
        // 会被判 "Invalid result for tools/call ... path: ['structuredContent']" 而整条连接失败。
        // 故列表统一包成 { data: [...] } —— 与本项目 REST 的 {ok,data} 约定一致，
        // 且官方自检脚本的取值逻辑（data.data !== undefined ? data.data : data）能自动解包。
        // 返回对象时原样透传，不改动既有契约。content.text 与 structuredContent 内容始终一致。
        const data = r.body.data;
        const structured = (data !== null && typeof data === 'object' && !Array.isArray(data))
          ? data
          : { data: Array.isArray(data) ? data : [data] };
        return rpc({ content: [{ type: 'text', text: JSON.stringify(structured) }], structuredContent: structured });
      }
      // ② 未知 method：按 JSON-RPC 规范回 -32601（HTTP 200，错误放在 error 对象里）。
      //    以前回的是自定义 {ok:false} + 4xx，客户端会当成传输层故障、整条连接判死；
      //    改成标准错误对象后，客户端最多记一条警告，不会拖垮整个 server。
      return rpc(null, { http: 200, body: { jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'Method not found: ' + body.method } } });
    }
    if (p === '/mcp' && req.method === 'GET') {
      // 规范要求：不支持服务端主动推送的服务器，对 GET 要么回 SSE 流、要么回 405。
      // 明确想要 SSE 的客户端给 405（别让它一直挂着等流），其余情况回一份自述信息方便排障。
      const accept = String(req.headers.accept || '');
      if (accept.includes('text/event-stream')) { res.writeHead(405, { Allow: 'POST' }); res.end(); return; }
      return json(res, 200, { ok: true, data: { server: 'project-workbench-mcp', transport: 'streamable-http', methods: ['initialize', 'notifications/initialized', 'ping', 'tools/list', 'tools/call'] } });
    }

    /* ---- /api 全区：需登录 ---- */
    if (p.startsWith('/api/')) {
      if (!me) return bad(res, 401, 'unauthorized');
      // 实时刷新角色与权限（管理员改授权后即时生效，无需重登）
      const meRow = await getRow('wb_users', me.id);
      if (!meRow) return bad(res, 401, '账号不存在或已删除');
      me.role = meRow.role; me.perms = effPerms(meRow); me.name = meRow.name; me.title = meRow.title; me.img = meRow.img;
      const can = perm => me.role === 'admin' || me.perms.has(perm);
      const requirePerm = perm => { if (!can(perm)) { bad(res, 403, '无此操作权限（需授权：' + perm + '），请联系负责人'); return false; } return true; };
      const requireAdmin = () => requirePerm('admin');

      // 提醒开关存到账号上，服务端推之前会先看这个开关（默认关，得自己打开才推）
      if (p === '/api/me/notif-prefs' && req.method === 'POST') {
        const b = await readBody(req); const prefs = {};
        ['notif_assign', 'notif_overdue', 'notif_standup'].forEach(k => { if (b[k] !== undefined) prefs[k] = !!b[k]; });
        await patchRow('wb_users', me.id, { notif_prefs: JSON.stringify(prefs) });
        await track(me.id, '更新提醒开关', JSON.stringify(prefs));
        return ok(res, prefs);
      }
      // 发一份站会摘要到自己钉钉（dry_run=true 只拼内容不发，用来先看一眼）
      if (p === '/api/me/standup' && req.method === 'POST') {
        const b = await readBody(req); const dry = b.dry_run === true;
        const r = await notifyUser(me.id, 'standup', '今日站会摘要', await standupText(me.id), dry);
        if (!dry) await patchRow('wb_users', me.id, { last_standup: new Date().toISOString().slice(0, 10) });
        return ok(res, r);
      }
      if (p === '/api/me/profile' && req.method === 'POST') {
        const b = await readBody(req); const patch = {};
        if (b.name !== undefined && String(b.name).trim()) patch.name = String(b.name).trim();
        if (b.title !== undefined) patch.title = String(b.title);
        if (Object.keys(patch).length) { await patchRow('wb_users', me.id, patch); await track(me.id, '更新个人资料', me.id); }
        return ok(res, true);
      }
      if (p === '/api/bootstrap') {
        // 每日站会摘要：开关打开的话，每天早上第一次打开工作台推一次，推完当天不再重复
        try {
          const meRow = await getRow('wb_users', me.id);
          const today = new Date().toISOString().slice(0, 10);
          if (meRow && notifOn(meRow, 'standup') && meRow.last_standup !== today && new Date().getHours() >= 7) {
            await notifyUser(me.id, 'standup', '今日站会摘要', await standupText(me.id));
            await patchRow('wb_users', me.id, { last_standup: today });
          }
        } catch (e) { await track(me.id, '站会摘要失败', e.message); }
        return ok(res, await buildBootstrap(me));
      }

      // —— 成员账号管理（需 account.manage 权限；登录仅钉钉 OAuth）——
      if (p === '/api/users' && req.method === 'GET') {
        if (!requirePerm('account.manage')) return;
        const rows = await getAll('wb_users', { order: 'created_at.asc' });
        return ok(res, rows.map(u => ({ id: u.id, name: u.name, account: u.account, title: u.title, role: u.role, img: u.img, avatar_url: u.avatar_url || '', online: u.online, dingtalk_name: u.dingtalk_name || '', dingtalk_userid: u.dingtalk_userid || '', dingtalk_jobno: u.dingtalk_jobno || '', perms: permsOf(u), bound: !!(u.dingtalk_openid || u.dingtalk_unionid), created_at: u.created_at })));
      }
      if (p === '/api/perm-catalog' && req.method === 'GET') {
        if (!requirePerm('account.manage')) return;
        return ok(res, { catalog: PERM_CATALOG, all: ALL_PERMS, defaultMember: DEFAULT_MEMBER_PERMS });
      }
      if (p === '/api/users' && req.method === 'POST') {
        if (!requirePerm('account.manage')) return;
        const b = await readBody(req);
        if (!b.name || !b.account) return bad(res, 400, '姓名和账号（花名拼音）必填');
        const ex = await getAll('wb_users', { filters: [['account', 'eq.' + String(b.account).trim()]] });
        if (ex[0]) return bad(res, 409, '账号已存在');
        const id = 'u_' + uuid().slice(0, 8);
        const permsArr = Array.isArray(b.perms) ? b.perms.filter(x => ALL_PERMS.includes(x)) : [];
        const row = { id, name: String(b.name).trim(), account: String(b.account).trim(), title: (b.title || '成员').trim(), role: b.role === 'admin' ? 'admin' : 'member', img: Number(b.img) || (1 + Math.floor(Math.random() * 70)), online: false, pwd_hash: JSON.stringify(permsArr) };
        if (b.dingtalk_name) row.dingtalk_name = String(b.dingtalk_name);
        if (b.dingtalk_userid) row.dingtalk_userid = String(b.dingtalk_userid);
        if (b.dingtalk_jobno) row.dingtalk_jobno = String(b.dingtalk_jobno);
        const created = await insertRow('wb_users', row);
        await track(me.id, '新建账号', created.name);
        return ok(res, { id: created.id, name: created.name });
      }
      let mu = /^\/api\/users\/([\w-]+)$/.exec(p);
      if (mu) {
        if (!requirePerm('account.manage')) return;
        if (req.method === 'PATCH' || req.method === 'PUT') {
          const b = await readBody(req); const patch = {};
          if ('name' in b) patch.name = String(b.name);
          if ('title' in b) patch.title = String(b.title);
          if ('role' in b && ['admin', 'member'].includes(b.role)) patch.role = b.role;
          if ('img' in b) patch.img = Number(b.img);
          if ('online' in b) patch.online = !!b.online;
          if ('dingtalk_name' in b) patch.dingtalk_name = b.dingtalk_name || null;
          if ('dingtalk_userid' in b) patch.dingtalk_userid = b.dingtalk_userid || null;
          if ('dingtalk_jobno' in b) patch.dingtalk_jobno = b.dingtalk_jobno || null;
          if ('avatar_url' in b) patch.avatar_url = b.avatar_url || null;   // 留空即清除，回退到占位头像
          if ('perms' in b && Array.isArray(b.perms)) patch.pwd_hash = JSON.stringify(b.perms.filter(x => ALL_PERMS.includes(x)));
          if (b.unbind) { patch.dingtalk_openid = null; patch.dingtalk_unionid = null; }
          if (!Object.keys(patch).length) return bad(res, 400, 'nothing to update');
          await patchRow('wb_users', mu[1], patch); await track(me.id, '编辑账号', mu[1]);
          return ok(res, true);
        }
        if (req.method === 'DELETE') {
          if (String(me.id) === mu[1]) return bad(res, 400, '不能删除自己');
          await delRow('wb_users', mu[1]); await track(me.id, '删除账号', mu[1]);
          return ok(res, true);
        }
      }

      // —— 日程 ——
      if (p === '/api/events' && req.method === 'GET') {
        const day = u.searchParams.get('day');
        const filters = day ? [['day', 'eq.' + day]] : [];
        return ok(res, await getAll('wb_events', { filters, order: 'day.asc' }));
      }
      if (p === '/api/events' && req.method === 'POST') {
        if (!requirePerm('event.create')) return;
        const b = await readBody(req); const row = pick('wb_events', b); row.id = 'e_' + uuid().slice(0, 8);
        const created = await insertRow('wb_events', row); await track(me.id, '新建日程', created.title);
        return ok(res, created);
      }
      let m = /^\/api\/events\/([\w-]+)$/.exec(p);
      if (m && req.method === 'DELETE') {
        if (!requirePerm('event.delete')) return;
        await delRow('wb_events', m[1]); await track(me.id, '删除日程', m[1]);
        return ok(res, true);
      }

      // —— 任务评论 ——
      const cmPath = /^\/api\/tasks\/([^/]+)\/comments$/.exec(p);
      if (cmPath && req.method === 'GET') {
        const rows = await getAll('wb_task_comments', { order: 'created_at.asc' });
        return ok(res, rows.filter(r => r.task_id === cmPath[1]));
      }
      if (cmPath && req.method === 'POST') {
        const b = await readBody(req);
        if (!b.body || !String(b.body).trim()) return bad(res, 400, '评论内容必填');
        const created = await insertRow('wb_task_comments', { id: 'cm_' + uuid().slice(0, 8), task_id: cmPath[1], user_id: me.id, body: String(b.body).trim() });
        await track(me.id, '发表评论', cmPath[1]);
        return ok(res, created);
      }
      const cmDel = /^\/api\/comments\/([^/]+)$/.exec(p);
      if (cmDel && req.method === 'DELETE') {
        await delRow('wb_task_comments', cmDel[1]); await track(me.id, '删除评论', cmDel[1]);
        return ok(res, true);
      }

      // —— 项目里程碑 ——
      const msPath = /^\/api\/projects\/([^/]+)\/milestones$/.exec(p);
      if (msPath && req.method === 'GET') {
        const rows = await getAll('wb_milestones', { order: 'date.asc' });
        return ok(res, rows.filter(r => r.project_id === msPath[1]));
      }
      if (msPath && req.method === 'POST') {
        const b = await readBody(req);
        if (!b.title || !b.date) return bad(res, 400, '里程碑的日期和标题必填');
        const created = await insertRow('wb_milestones', { id: 'ms_' + uuid().slice(0, 8), project_id: msPath[1], date: String(b.date), title: String(b.title), note: b.note ? String(b.note) : '', done: !!b.done });
        await track(me.id, '新建里程碑', created.title);
        return ok(res, created);
      }
      const msOne = /^\/api\/milestones\/([^/]+)$/.exec(p);
      if (msOne && req.method === 'PATCH') {
        const b = await readBody(req); const patch = {};
        for (const k of ['date', 'title', 'note', 'done']) if (b[k] !== undefined) patch[k] = b[k];
        await patchRow('wb_milestones', msOne[1], patch); await track(me.id, '更新里程碑', msOne[1]);
        return ok(res, true);
      }
      if (msOne && req.method === 'DELETE') {
        await delRow('wb_milestones', msOne[1]); await track(me.id, '删除里程碑', msOne[1]);
        return ok(res, true);
      }

      // —— 项目文档：正文在钉钉在线文档里，这里只存链接和归档信息 ——
      const dcPath = /^\/api\/projects\/([^/]+)\/docs$/.exec(p);
      if (dcPath && req.method === 'GET') {
        const rows = await getAll('wb_docs', { order: 'created_at.desc' });
        return ok(res, rows.filter(r => r.project_id === dcPath[1]));
      }
      if (dcPath && req.method === 'POST') {
        const b = await readBody(req);
        if (!b.title || !b.url) return bad(res, 400, '文档标题和钉钉在线文档链接必填');
        const created = await insertRow('wb_docs', { id: 'd_' + uuid().slice(0, 8), project_id: dcPath[1], client_id: b.client_id || '', title: String(b.title), type: String(b.type || '其他'), status: String(b.status || '草稿'), url: String(b.url), note: b.note ? String(b.note) : '', created_by: me.id });
        await track(me.id, '挂接项目文档', created.title);
        return ok(res, created);
      }
      const dcOne = /^\/api\/docs\/([^/]+)$/.exec(p);
      if (dcOne && req.method === 'PATCH') {
        const b = await readBody(req); const patch = {};
        for (const k of ['title', 'type', 'status', 'url', 'note', 'project_id', 'client_id']) if (b[k] !== undefined) patch[k] = b[k];
        await patchRow('wb_docs', dcOne[1], patch); await track(me.id, '更新项目文档', dcOne[1]);
        return ok(res, true);
      }
      if (dcOne && req.method === 'DELETE') {
        await delRow('wb_docs', dcOne[1]); await track(me.id, '移除项目文档', dcOne[1]);
        return ok(res, true);
      }

      // —— 任务附件：文件在钉钉知识库里，这里只存知识库文档链接，不上传文件 ——
      const tfPath = /^\/api\/tasks\/([^/]+)\/files$/.exec(p);
      if (tfPath && req.method === 'GET') {
        const rows = await getAll('wb_task_files', { order: 'created_at.desc' });
        return ok(res, rows.filter(r => r.task_id === tfPath[1]));
      }
      if (tfPath && req.method === 'POST') {
        const b = await readBody(req);
        if (!b.title || !b.url) return bad(res, 400, '附件标题和钉钉知识库链接必填');
        const created = await insertRow('wb_task_files', { id: 'f_' + uuid().slice(0, 8), task_id: tfPath[1], title: String(b.title), url: String(b.url), created_by: me.id });
        await track(me.id, '挂接任务附件', created.title);
        return ok(res, created);
      }
      const tfOne = /^\/api\/files\/([^/]+)$/.exec(p);
      if (tfOne && req.method === 'DELETE') {
        await delRow('wb_task_files', tfOne[1]); await track(me.id, '移除任务附件', tfOne[1]);
        return ok(res, true);
      }

      // —— 子任务：一个任务拆成几步，各有执行人和截止日 ——
      const stPath = /^\/api\/tasks\/([^/]+)\/subtasks$/.exec(p);
      if (stPath && req.method === 'GET') {
        const rows = await getAll('wb_subtasks', { order: 'id.asc' });
        return ok(res, rows.filter(r => r.task_id === stPath[1]));
      }
      if (stPath && req.method === 'POST') {
        const b = await readBody(req);
        if (!b.title || !String(b.title).trim()) return bad(res, 400, '子任务标题必填');
        const created = await insertRow('wb_subtasks', { id: 'st_' + uuid().slice(0, 8), task_id: stPath[1], title: String(b.title).trim(), done: false, owner_id: b.owner_id || '', due_date: b.due_date ? String(b.due_date) : '', created_by: me.id });
        await track(me.id, '新建子任务', created.title);
        return ok(res, created);
      }
      const stOne = /^\/api\/subtasks\/([^/]+)$/.exec(p);
      if (stOne && (req.method === 'PATCH' || req.method === 'PUT')) {
        const b = await readBody(req); const patch = {};
        for (const k of ['title', 'done', 'owner_id', 'due_date']) if (b[k] !== undefined) patch[k] = b[k];
        await patchRow('wb_subtasks', stOne[1], patch); await track(me.id, '更新子任务', stOne[1]);
        return ok(res, true);
      }
      if (stOne && req.method === 'DELETE') {
        await delRow('wb_subtasks', stOne[1]); await track(me.id, '删除子任务', stOne[1]);
        return ok(res, true);
      }

      // —— 操作记录与回滚：以版本表为准，页面和 MCP 的每一次写入都在里面 ——
      if (p === '/api/activity' && req.method === 'GET') {
        const all = await getAll('wb_versions', { order: 'created_at.desc', limit: 600 });
        if (!isAdmin(me)) {
          return ok(res, { mode: 'self', items: all.filter(v => v.actor_id === me.id).slice(0, 200).map(v => ({ id: v.id, at: v.created_at, action: v.action, table: v.entity_table, entity_id: v.entity_id, source: v.source, fields: v.fields })) });
        }
        const g = {};
        all.forEach(v => {
          const k = (v.actor_id || '?') + '|' + (v.source || 'ui');
          if (!g[k]) g[k] = { actor_id: v.actor_id, source: v.source, count: 0, last: v.created_at };
          g[k].count++;
        });
        return ok(res, { mode: 'admin', groups: Object.values(g).sort((a, b) => b.count - a.count) });
      }
      const actItems = /^\/api\/activity\/items\/([^/]+)\/([^/]+)$/.exec(p);
      if (actItems && req.method === 'GET') {
        const all = await getAll('wb_versions', { order: 'created_at.desc', limit: 600 });
        const rows = all.filter(v => (v.actor_id || '?') === actItems[1] && (v.source || 'ui') === actItems[2])
          .slice(0, 200).map(v => ({ id: v.id, at: v.created_at, action: v.action, table: v.entity_table, entity_id: v.entity_id, source: v.source, fields: v.fields }));
        return ok(res, rows);
      }
      const verOne = /^\/api\/versions\/([^/]+)$/.exec(p);
      if (verOne && req.method === 'GET') {
        const rows = await getAll('wb_versions', { filters: [['id', 'eq.' + verOne[1]]], limit: 1 });
        return ok(res, rows[0] || null);
      }
      const verRb = /^\/api\/versions\/([^/]+)\/rollback$/.exec(p);
      if (verRb && req.method === 'POST') {
        const rows = await getAll('wb_versions', { filters: [['id', 'eq.' + verRb[1]]], limit: 1 });
        const v = rows[0]; if (!v) return bad(res, 404, '找不到这条操作记录');
        if (!isAdmin(me) && v.actor_id !== me.id) return bad(res, 403, '只能撤销自己做的操作');
        const before = v.before_data ? JSON.parse(v.before_data) : null;
        const after = v.after_data ? JSON.parse(v.after_data) : null;
        const t = v.entity_table; const eid = v.entity_id;
        if (!t || !eid) return bad(res, 404, '这条记录没有关联到具体数据，没法撤销');
        const row = await getRow(t, eid);
        if (after && !before) {
          // 当初是新建 → 撤销就是删掉
          if (row) await delRow(t, eid);
        } else if (before && !after) {
          // 当初是删除 → 撤销就是放回去
          if (!row) await insertRow(t, before);
        } else if (before && after) {
          // 当初是修改 → 把改动过的字段改回旧值
          const patch = {};
          Object.keys(after).forEach(k => { if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) patch[k] = before[k] === undefined ? null : before[k]; });
          if (Object.keys(patch).length) await patchRow(t, eid, patch);
        }
        await recordVersion(t, eid, 'rollback', after, before, me, 'ui', null, '撤销了第 ' + v.id + ' 次操作');
        await track(me.id, '撤销操作', 'version#' + v.id + ' on ' + t + '/' + eid);
        return ok(res, true);
      }

      // —— 项目 ——
      if (p === '/api/projects' && req.method === 'POST') {
        if (!requirePerm('project.create')) return;
        const b = await readBody(req);
        if (!b.client_id) return bad(res, 400, '项目必须归属客户（client_id 必填）');
        const row = pick('wb_projects', b); row.id = 'p_' + uuid().slice(0, 8);
        if (Array.isArray(row.members)) row.members = JSON.stringify(row.members);
        const created = await insertRow('wb_projects', row); await track(me.id, '新建项目', created.name);
        return ok(res, decodeRow('wb_projects', created));
      }

      // —— 任务 ——
      if (p === '/api/tasks' && req.method === 'POST') {
        if (!requirePerm('task.create')) return;
        const b = await readBody(req); const row = pick('wb_tasks', b); row.id = 't_' + uuid().slice(0, 8);
        if (!row.owner_id) row.owner_id = me.id;
        if (Array.isArray(row.tags)) row.tags = JSON.stringify(row.tags);
        const created = await insertRow('wb_tasks', row); await track(me.id, '新建任务', created.title);
        // 指给别人做的，推一条到他钉钉
        if (created.owner_id && created.owner_id !== me.id) {
          notifyUser(created.owner_id, 'assign', '有新任务分给你', '「' + created.title + '」，截止 ' + (created.due || '未定') + '。发起人：' + me.name);
        }
        return ok(res, decodeRow('wb_tasks', created));
      }
      if (p === '/api/tasks/move' && req.method === 'POST') {
        if (!requirePerm('task.move')) return;
        const { id, lane } = await readBody(req);
        if (!id || !lane) return bad(res, 400, 'id 和 lane 必填');
        await patchRow('wb_tasks', id, { lane }); await track(me.id, '看板拖拽', id + ' → ' + lane);
        return ok(res, true);
      }
      if (p === '/api/tasks/toggle' && req.method === 'POST') {
        if (!requirePerm('task.edit')) return;
        const { id, done } = await readBody(req);
        const t = await getRow('wb_tasks', id); if (!t) return bad(res, 404, '任务不存在');
        const nd = done === undefined ? !t.done : !!done;
        await patchRow('wb_tasks', id, { done: nd }); await track(me.id, nd ? '完成任务' : '恢复任务', t.title);
        return ok(res, { id, done: nd });
      }
      m = /^\/api\/tasks\/([\w-]+)$/.exec(p);
      if (m) {
        if (req.method === 'PUT' || req.method === 'PATCH') {
          if (!requirePerm('task.edit')) return;
          const b = await readBody(req); const patch = pick('wb_tasks', b);
          if (Array.isArray(patch.tags)) patch.tags = JSON.stringify(patch.tags);
          const oldRow = await getRow('wb_tasks', m[1]);
          const r = await uiUpdate('wb_tasks', m[1], patch, me); if (r.error) return bad(res, 409, r.error);
          // 换了执行人就通知新的人；从没超期变成超期了也推一条
          const afterRow = await getRow('wb_tasks', m[1]);
          if (afterRow && patch.owner_id && afterRow.owner_id !== me.id && (!oldRow || oldRow.owner_id !== afterRow.owner_id)) {
            notifyUser(afterRow.owner_id, 'assign', '有任务转给你', '「' + afterRow.title + '」，截止 ' + (afterRow.due || '未定'));
          }
          if (afterRow && afterRow.overdue && (!oldRow || !oldRow.overdue) && !afterRow.done && afterRow.owner_id) {
            notifyUser(afterRow.owner_id, 'overdue', '任务逾期了', '「' + afterRow.title + '」已过截止日 ' + (afterRow.due || '') + '，尽快处理');
          }
          return ok(res, true);
        }
        if (req.method === 'DELETE') { if (!requirePerm('task.delete')) return; await delRow('wb_tasks', m[1]); await track(me.id, '删除任务', m[1]); return ok(res, true); }
      }

      // —— 留言 ——
      if (p === '/api/messages' && req.method === 'POST') {
        const { user_id, text } = await readBody(req);
        if (!text) return bad(res, 400, '留言不能为空');
        const created = await insertRow('wb_messages', { id: 'm_' + uuid().slice(0, 8), user_id, from_me: true, text });
        await track(me.id, '发送留言', '→ ' + user_id);
        // 以前这里会给对方自动回一句固定话，那是假的。现在只如实记录发出的留言。
        return ok(res, { message: created });
      }

      // —— 埋点 ——
      if (p === '/api/track' && req.method === 'POST') {
        const { event, detail } = await readBody(req);
        await track(me.id, event || 'page_view', detail || ''); return ok(res, true);
      }

      // —— 客户 CRUD（按原子权限：create/edit/delete）——
      if (p === '/api/clients' && req.method === 'GET') { if (!requirePerm('clients')) return; return ok(res, await getAll('wb_clients', { order: 'created_at.desc' })); }
      if (p === '/api/clients' && req.method === 'POST') {
        if (!requirePerm('client.create')) return;
        const b = await readBody(req); const row = pick('wb_clients', b); row.id = 'c_' + uuid().slice(0, 8);
        const created = await insertRow('wb_clients', row); await track(me.id, '新建客户', created.name); return ok(res, created);
      }
      m = /^\/api\/clients\/([\w-]+)$/.exec(p);
      if (m) {
        if (req.method === 'PUT' || req.method === 'PATCH') { if (!requirePerm('client.edit')) return; const b = await readBody(req); const r = await uiUpdate('wb_clients', m[1], pick('wb_clients', b), me); if (r.error) return bad(res, 409, r.error); await track(me.id, '编辑客户', m[1]); return ok(res, true); }
        if (req.method === 'DELETE') { if (!requirePerm('client.delete')) return; const c = await getRow('wb_clients', m[1]); await delRow('wb_clients', m[1]); await track(me.id, '删除客户', c ? c.name : m[1]); return ok(res, true); }
      }

      // —— 结算 CRUD（按原子权限）——
      if (p === '/api/settlements' && req.method === 'GET') {
        if (!requirePerm('clients')) return;
        const cid = u.searchParams.get('client_id');
        return ok(res, await getAll('wb_settlements', { filters: cid ? [['client_id', 'eq.' + cid]] : [] }));
      }
      if (p === '/api/settlements' && req.method === 'POST') {
        if (!requirePerm('settlement.create')) return;
        const b = await readBody(req); const row = pick('wb_settlements', b); row.id = 's_' + uuid().slice(0, 8);
        const created = await insertRow('wb_settlements', row); await track(me.id, '新建结算', created.invoice_no || created.id); return ok(res, created);
      }
      m = /^\/api\/settlements\/([\w-]+)$/.exec(p);
      if (m) {
        if (req.method === 'PUT' || req.method === 'PATCH') { if (!requirePerm('settlement.edit')) return; const b = await readBody(req); const r = await uiUpdate('wb_settlements', m[1], pick('wb_settlements', b), me); if (r.error) return bad(res, 409, r.error); await track(me.id, '编辑结算', m[1]); return ok(res, true); }
        if (req.method === 'DELETE') { if (!requirePerm('settlement.delete')) return; await delRow('wb_settlements', m[1]); await track(me.id, '删除结算', m[1]); return ok(res, true); }
      }

      // —— 管理后台（需 admin 模块权限）——
      if (p === '/api/admin/stats') { if (!requirePerm('admin')) return; return ok(res, await adminStats()); }
      m = /^\/api\/admin\/table\/(\w+)$/.exec(p);
      if (m) {
        if (!requirePerm('admin')) return;
        const t = m[1];
        if (!ADMIN_TABLES.includes(t)) return bad(res, 400, '非白名单表');
        const rows = await getAll(t, { order: (t === 'wb_tracking' || t === 'wb_mcp_audit') ? 'id.desc' : 'created_at.desc', limit: 500 });
        return ok(res, { table: t, rows: rows.map(r => decodeRow(t, r)) });
      }

      // —— MCP Token 管理（需 mcp.token.manage；可绑定账号 + 限定工具范围）——
      /* ---- 我的 MCP 接入（员工自助领取，任何登录用户可用）---- */
      // 发出去的 Token 权限永远等于该员工账号的原子权限，所以不存在越权：
      // 他能用 MCP 做的，就是在网页上能做的那些事。
      if (p === '/api/my/mcp-access' && req.method === 'POST') {
        const toks = await getAll('wb_mcp_tokens', { order: 'created_at.desc' });
        // 一人一把：先把该账号此前领过的自助 Token 停用
        for (const t of toks) {
          const mt = unpackTokenName(t.name);
          if (mt.owner_id === me.id && mt.label.indexOf(SELF_TOKEN_PREFIX) === 0 && t.active) {
            await patchRow('wb_mcp_tokens', t.id, { active: false });
          }
        }
        const plain = 'wb_mcp_' + (me.role === 'admin' ? 'admin_' : 'member_') + crypto.randomBytes(12).toString('hex');
        const id = 'tk_' + uuid().slice(0, 8);
        await insertRow('wb_mcp_tokens', {
          id, name: packTokenName(SELF_TOKEN_PREFIX + me.name, me.id, []), token_hash: hashPw(plain), role: me.role, active: true,
        });
        await track(me.id, 'MCP调用', '自助领取 MCP Token ' + id);
        return ok(res, { id, token: plain, message: '明文仅此一次可见；重新生成会让旧 Token 立即失效' });
      }

      // —— 审批：低排位覆盖高排位的改动，在这里由负责人裁决 ——
      if (p === '/api/approvals' && req.method === 'GET') {
        if (!requirePerm('mcp.audit.view')) return;
        const list = await getAll('wb_approvals', { order: 'created_at.desc' });
        return ok(res, list.slice(0, 200));
      }
      m = /^\/api\/approvals\/([\w-]+)\/(approve|reject)$/.exec(p);
      if (m && req.method === 'POST') {
        if (!isAdmin(me)) return bad(res, 403, '只有负责人能审批');
        const ap = await getRow('wb_approvals', m[1]);
        if (!ap) return bad(res, 404, '这条审批不存在');
        if (ap.status !== 'pending') return bad(res, 400, '这条已经处理过了');
        const nb = await readBody(req);
        if (m[2] === 'approve') {
          const patch = JSON.parse(ap.proposed_data || '{}');
          const before = await getRow(ap.entity_table, ap.entity_id);
          if (ap.action === 'delete') await delRow(ap.entity_table, ap.entity_id);
          else await patchRow(ap.entity_table, ap.entity_id, patch);
          const after = await getRow(ap.entity_table, ap.entity_id);
          await recordVersion(ap.entity_table, ap.entity_id, ap.action || 'update', before, after, me, 'approval', Object.keys(patch), nb.note || '');
          await track(me.id, '审批通过', ap.entity_table + ' ' + ap.entity_id);
        } else {
          await track(me.id, '审批驳回', ap.entity_table + ' ' + ap.entity_id);
        }
        await patchRow('wb_approvals', ap.id, { status: m[2] === 'approve' ? 'approved' : 'rejected', reviewer_id: me.id, review_note: nb.note || '', reviewed_at: new Date().toISOString() });
        return ok(res, true);
      }

      if (p === '/api/mcp/tokens' && req.method === 'GET') {
        if (!requirePerm('mcp.token.manage')) return;
        const toks = await getAll('wb_mcp_tokens', { order: 'created_at.desc' });
        const users = await getAll('wb_users');
        const un = {}; users.forEach(x => { un[x.id] = x.name; });
        return ok(res, toks.map(t => { const mt = unpackTokenName(t.name); return { id: t.id, name: mt.label, role: t.role, active: t.active, owner_id: mt.owner_id, owner_name: un[mt.owner_id] || '', scopes: mt.scopes, token: decToken(t.token_enc) || '', last_used_at: t.last_used_at, created_at: t.created_at }; }));
      }
      if (p === '/api/mcp/tokens' && req.method === 'POST') {
        if (!requirePerm('mcp.token.manage')) return;
        const b = await readBody(req);
        const role = b.role === 'admin' ? 'admin' : 'member';
        const plain = 'wb_mcp_' + (role === 'admin' ? 'admin_' : 'member_') + crypto.randomBytes(12).toString('hex');
        const id = 'tk_' + uuid().slice(0, 8);
        const row = { id, name: packTokenName(b.name, b.owner_id, b.scopes), token_hash: hashPw(plain), token_enc: encToken(plain), role, active: true };
        await insertRow('wb_mcp_tokens', row);
        await track(me.id, 'MCP调用', '创建 token ' + id);
        return ok(res, { id, token: plain, message: 'Token 明文仅此一次可见，请妥善保存' });
      }
      m = /^\/api\/mcp\/tokens\/([\w-]+)$/.exec(p);
      if (m && (req.method === 'PATCH' || req.method === 'PUT')) {
        if (!requirePerm('mcp.token.manage')) return;
        const b = await readBody(req); const patch = {};
        if ('active' in b) patch.active = !!b.active;
        if ('role' in b && ['admin', 'member'].includes(b.role)) patch.role = b.role;
        if ('name' in b || 'owner_id' in b || 'scopes' in b) {
          const cur = unpackTokenName((await getRow('wb_mcp_tokens', m[1]) || {}).name);
          const label = ('name' in b) ? String(b.name) : cur.label;
          const ownerId = ('owner_id' in b) ? (b.owner_id || '') : cur.owner_id;
          const scopes = ('scopes' in b && Array.isArray(b.scopes)) ? b.scopes : cur.scopes;
          patch.name = packTokenName(label, ownerId, scopes);
        }
        if (!Object.keys(patch).length) return bad(res, 400, 'nothing to update');
        await patchRow('wb_mcp_tokens', m[1], patch); return ok(res, true);
      }

      // —— MCP 审计（需 mcp.audit.view）——
      if (p === '/api/mcp/audit' && req.method === 'GET') {
        if (!requirePerm('mcp.audit.view')) return;
        const filters = [];
        const tool = u.searchParams.get('tool'), tt = u.searchParams.get('target_table'), actor = u.searchParams.get('actor');
        const from = u.searchParams.get('from'), to = u.searchParams.get('to');
        if (tool) filters.push(['tool', 'eq.' + tool]);
        if (tt) filters.push(['target_table', 'eq.' + tt]);
        if (actor) filters.push(['actor', 'eq.' + actor]);
        if (from) filters.push(['created_at', 'gte.' + from]);
        if (to) filters.push(['created_at', 'lte.' + to]);
        return ok(res, await getAll('wb_mcp_audit', { filters, order: 'id.desc', limit: 300 }));
      }
      m = /^\/api\/mcp\/rollback\/(\d+)$/.exec(p);
      if (m && req.method === 'POST') {
        if (!requirePerm('mcp.rollback')) return;
        const r = await doRollback(m[1], me.name, me.role);
        return json(res, r.http, r.body);
      }

      return bad(res, 404, 'not found: ' + p);
    }

    return bad(res, 404, 'not found');
  } catch (e) {
    console.error('[err]', p, e.message);
    return bad(res, e.status && e.status >= 400 ? e.status : 500, e.message || 'server error');
  }
});

server.listen(PORT, HOST, () => console.log(APP_NAME + ' listening on ' + HOST + ':' + PORT));
