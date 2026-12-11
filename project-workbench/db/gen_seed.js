// gen_seed.js —— 生成完整 migration.sql（建表 + RLS 平铺策略 + scrypt 加密种子）
// 铁律：无 DO $$ 块；策略排在种子前；显式 TEXT 主键 + ON CONFLICT (id) DO NOTHING 保证幂等
'use strict';
const crypto = require('crypto');
const fs = require('fs');

const hashPw = pw => { const s = crypto.randomBytes(16).toString('hex'); return s + ':' + crypto.scryptSync(pw, s, 64).toString('hex'); };
const q = v => {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return "'" + String(v).replace(/'/g, "''") + "'";
};
const j = v => q(JSON.stringify(v)); // JSON 存 TEXT 列

/* ============ 种子数据 ============ */
const USERS = [
  { id: 'u1', name: '月夜', account: 'yueye',   pw: 'yy@2026', title: '技术负责人',       role: 'admin',  img: 12, online: true,  dt: '1062695814-580275369',     dtn: '杨瑒(月夜)',       dtj: '' },
  { id: 'u2', name: '来金', account: 'laijin',  pw: 'lj@2026', title: '行政/财务',        role: 'member', img: 47, online: true,  dt: '0652634243857868',         dtn: '来金',             dtj: '0652634243857868' },
  { id: 'u3', name: '张巍', account: 'zhangwei',pw: 'zw@2026', title: '技术工程师/讲师',  role: 'member', img: 33, online: false, dt: '01091432778925',           dtn: '张巍',             dtj: '01091432778925' },
  { id: 'u4', name: '木兰', account: 'mulan',   pw: 'ml@2026', title: '业务决策者/讲师',  role: 'admin',  img: 15, online: true,  dt: '026803501757145624',       dtn: '冯杰楠【木兰】',   dtj: '026803501757145624' },
  { id: 'u5', name: '夏花', account: 'xiahua',  pw: 'xh@2026', title: '业务中台/讲师',    role: 'admin',  img: 68, online: true,  dt: '544238281956991471',       dtn: '夏靖婷【夏花】',   dtj: '544238281956991471' },
  { id: 'u6', name: '子枝', account: 'zizhi',   pw: 'zz@2026', title: '实施工程师',       role: 'member', img: 51, online: false, dt: '0131343522661139035993',   dtn: '张龙飞（子枝）',   dtj: '0131343522661139035993' },
  { id: 'u7', name: '桃花', account: 'taohua',  pw: 'th@2026', title: '技术工程师/讲师',  role: 'member', img: 60, online: true,  dt: '2311255510860878',         dtn: '桃花',             dtj: '2311255510860878' },
  { id: 'u8', name: '姜力', account: 'jiangli', pw: 'jl@2026', title: '业务合伙人/讲师',  role: 'member', img: 26, online: false, dt: '013567435865996',        dtn: 'Any',              dtj: '013567435865996' },
];

const CLIENTS = [
  { id: 'c1', name: '星澜科技',   contact: '王海涛', phone: '13800001111', email: 'wang@xinglan.com',  industry: '互联网',   level: 'A', status: '签约', owner_id: 'u4', address: '杭州市西湖区文三路 100 号', note: '战略客户，官网+中台双线合作' },
  { id: 'c2', name: '云图数据',   contact: '李梦琪', phone: '13800002222', email: 'li@yuntu.io',       industry: '大数据',   level: 'A', status: '签约', owner_id: 'u5', address: '上海市浦东新区张江路 88 号', note: 'Q3 数据中台项目' },
  { id: 'c3', name: '橙子增长',   contact: '陈昊',   phone: '13800003333', email: 'chen@chengzi.cn',   industry: '营销增长', level: 'B', status: '签约', owner_id: 'u8', address: '深圳市南山区科技园 5 栋',   note: '用户增长实验合作' },
  { id: 'c4', name: '恒远供应链', contact: '赵国强', phone: '13800004444', email: 'zhao@hengyuan.com', industry: '供应链',   level: 'B', status: '潜在', owner_id: 'u4', address: '苏州市工业园区星湖街 218 号', note: 'ERP 迁移意向，待启动' },
];

const PROJECTS = [
  { id: 'p1', code: 'WEB',  name: '品牌官网改版',   client_id: 'c1', deadline: '8月26日',  progress: 64, highlight: true,  members: ['u3', 'u4', 'u5'], extra: 4, total: 42, done: 27, overdue: 3, days_left: 8,  status: '进行中', contract_amount: 480000, billing_status: '部分回款' },
  { id: 'p2', code: 'DATA', name: 'Q3 数据中台',    client_id: 'c2', deadline: '9月12日',  progress: 38, highlight: false, members: ['u5', 'u7'],       extra: 2, total: 30, done: 11, overdue: 1, days_left: 18, status: '进行中', contract_amount: 620000, billing_status: '待回款' },
  { id: 'p3', code: 'GROW', name: '用户增长实验',   client_id: 'c3', deadline: '8月30日',  progress: 71, highlight: false, members: ['u8', 'u5'],       extra: 1, total: 24, done: 17, overdue: 0, days_left: 12, status: '进行中', contract_amount: 260000, billing_status: '已结清' },
  { id: 'p4', code: 'ERP',  name: '供应链系统迁移', client_id: 'c4', deadline: '10月18日', progress: 22, highlight: false, members: ['u3', 'u6'],       extra: 3, total: 36, done: 8,  overdue: 2, days_left: 54, status: '进行中', contract_amount: 890000, billing_status: '未结算' },
];

const SETTLEMENTS = [
  { id: 's1', client_id: 'c1', project_id: 'p1', amount: 480000, received: 200000, status: '部分回款', due_date: '8月30日', paid_at: '8月10日', invoice_no: 'INV-2026-0801', note: '首付款已到账，尾款验收后结' },
  { id: 's2', client_id: 'c1', project_id: 'p1', amount: 120000, received: 0,      status: '逾期',    due_date: '8月15日', paid_at: '',        invoice_no: 'INV-2026-0788', note: '设计增补款，客户走款流程延迟' },
  { id: 's3', client_id: 'c2', project_id: 'p2', amount: 620000, received: 0,      status: '待回款',  due_date: '9月20日', paid_at: '',        invoice_no: '',              note: '合同已签，首款待项目启动' },
  { id: 's4', client_id: 'c3', project_id: 'p3', amount: 260000, received: 260000, status: '已结清',  due_date: '8月05日', paid_at: '8月05日', invoice_no: 'INV-2026-0760', note: '一次性结清' },
  { id: 's5', client_id: 'c4', project_id: 'p4', amount: 890000, received: 0,      status: '未开始',  due_date: '10月30日',paid_at: '',        invoice_no: '',              note: 'ERP 迁移待启动，暂无回款计划' },
];

// dir = 负责人分组标签；lane=null 为个人任务清单，lane 有值为看板卡
const T = (id, title, project, owner_id, prio, due, overdue, done, dir, lane, tags, sub, files, comments, highlight) =>
  ({ id, title, project, owner_id, prio, due, overdue, done, dir, lane, tags, sub, files, comments, highlight });

const TASKS = [
  // —— 17 条个人任务（lane=null）——
  T('t1',  '首页视觉稿 v3 定稿',        'p1', 'u7', 'P0', '8月20日', true,  false, '设计',   null, ['视觉', '官网'], '3/5', 2, 4, true),
  T('t2',  '多语言方案调研',            'p1', 'u3', 'P1', '8月22日', false, false, '前端',   null, ['i18n'],        '1/4', 1, 2, false),
  T('t3',  '首页动效开发',              'p1', 'u7', 'P0', '8月24日', false, false, '前端',   null, ['动效'],        '2/6', 3, 5, true),
  T('t4',  '品牌手册终稿校对',          'p1', 'u4', 'P2', '8月21日', false, true,  '内容',   null, ['品牌'],        '5/5', 1, 0, false),
  T('t5',  '数据中台指标口径对齐',      'p2', 'u5', 'P0', '8月25日', false, false, '数据',   null, ['指标'],        '2/3', 2, 6, false),
  T('t6',  '中台数据源接入清单',        'p2', 'u5', 'P1', '8月28日', false, false, '数据',   null, ['接入'],        '0/8', 1, 1, false),
  T('t7',  '增长实验 A/B 结论复盘',     'p3', 'u8', 'P1', '8月19日', true,  false, '增长',   null, ['A/B'],         '4/4', 2, 3, false),
  T('t8',  '增长落地页文案优化',        'p3', 'u5', 'P2', '8月23日', false, true,  '增长',   null, ['文案'],        '3/3', 0, 1, false),
  T('t9',  'ERP 迁移风险评估表',        'p4', 'u6', 'P0', '8月26日', false, false, '实施',   null, ['风险'],        '1/5', 2, 2, false),
  T('t10', '供应链数据清洗脚本',        'p4', 'u3', 'P1', '9月02日', false, false, '实施',   null, ['脚本'],        '0/6', 1, 0, false),
  T('t11', '本月报销单整理',            '',   'u2', 'P2', '8月30日', false, false, '行政',   null, ['财务'],        '2/2', 1, 0, false),
  T('t12', '团队周会纪要归档',          '',   'u2', 'P2', '8月18日', false, true,  '行政',   null, ['会议'],        '1/1', 1, 0, false),
  T('t13', '客户回访计划排期',          'p1', 'u4', 'P1', '8月21日', false, false, '业务',   null, ['回访'],        '0/4', 0, 2, false),
  T('t14', '官网案例配图整理',          'p1', 'u7', 'P2', '8月27日', false, false, '设计',   null, ['素材'],        '3/6', 2, 1, false),
  T('t15', '中台权限模型设计',          'p2', 'u7', 'P0', '8月29日', false, false, '数据',   null, ['权限'],        '1/3', 1, 4, false),
  T('t16', '讲师课件 v2 更新',          '',   'u3', 'P1', '8月24日', false, false, '培训',   null, ['课件'],        '2/5', 1, 0, false),
  T('t17', '增长渠道投放复盘',          'p3', 'u7', 'P2', '8月22日', false, true,  '增长',   null, ['投放'],        '4/4', 0, 1, false),
  // —— 10 条看板卡（品牌官网改版 p1，lane 有值）——
  T('k1',  '多语言方案调研',        'p1', 'u3', 'P1', '8月22日', false, false, '前端', 'todo',   ['i18n'],  '1/4', 1, 2, false),
  T('k2',  '首页 hero 区重构',      'p1', 'u7', 'P0', '8月23日', false, false, '前端', 'todo',   ['重构'],  '0/5', 2, 1, false),
  T('k3',  '响应式断点适配',        'p1', 'u6', 'P2', '8月25日', false, false, '前端', 'todo',   ['适配'],  '0/3', 0, 0, false),
  T('k4',  '首页动效开发',          'p1', 'u7', 'P0', '8月24日', false, false, '前端', 'doing',  ['动效'],  '2/6', 3, 5, true),
  T('k5',  'CMS 内容模型接入',      'p1', 'u3', 'P1', '8月26日', false, false, '后端', 'doing',  ['CMS'],   '1/4', 1, 2, false),
  T('k6',  '视觉规范 v2 评审',      'p1', 'u4', 'P0', '8月19日', true,  false, '设计', 'review', ['规范'],  '2/2', 2, 6, true),
  T('k7',  '首页视觉稿 v1',         'p1', 'u3', 'P2', '8月16日', false, true,  '设计', 'done',   ['视觉'],  '5/5', 1, 0, false),
  T('k8',  '首页视觉稿 v2',         'p1', 'u5', 'P1', '8月18日', false, true,  '设计', 'done',   ['视觉'],  '5/5', 1, 2, false),
  T('k9',  '首页视觉稿 v3',         'p1', 'u7', 'P0', '8月20日', true,  false, '设计', 'review', ['视觉'],  '3/5', 2, 4, true),
  T('k10', '导航交互原型',          'p1', 'u5', 'P1', '8月21日', false, false, '设计', 'doing',  ['交互'],  '2/3', 1, 1, false),
];

const EVENTS = [
  { id: 'e1',  day: 18, time: '10:00', title: '产品评审',       meta: '六人参与 · 会议室 A', color: 'blue' },
  { id: 'e2',  day: 18, time: '14:30', title: '官网视觉走查',   meta: '设计 + 前端',         color: 'lime' },
  { id: 'e3',  day: 19, time: '09:30', title: '数据口径对齐会', meta: '云图数据 · 线上',     color: 'blue' },
  { id: 'e4',  day: 19, time: '16:00', title: '增长实验复盘',   meta: '橙子增长',            color: 'orange' },
  { id: 'e5',  day: 20, time: '11:00', title: '首页稿 v3 定稿', meta: '星澜科技',            color: 'lime' },
  { id: 'e6',  day: 20, time: '15:00', title: '周会',           meta: '全员 · 会议室 B',     color: 'grey' },
  { id: 'e7',  day: 21, time: '10:00', title: '上线评审',       meta: '里程碑 · 官网改版',   color: 'orange' },
  { id: 'e8',  day: 21, time: '14:00', title: '客户回访',       meta: '星澜科技 王海涛',     color: 'blue' },
  { id: 'e9',  day: 22, time: '09:00', title: '多语言方案评审', meta: '前端组',              color: 'grey' },
  { id: 'e10', day: 22, time: '13:30', title: '讲师备课',       meta: '桃花 / 木兰',         color: 'lime' },
  { id: 'e11', day: 25, time: '10:30', title: '中台指标评审',   meta: '云图数据',            color: 'blue' },
  { id: 'e12', day: 25, time: '16:30', title: '风险评估讨论',   meta: '恒远供应链',          color: 'orange' },
  { id: 'e13', day: 26, time: '09:00', title: '正式上线',       meta: '里程碑 · 官网改版',   color: 'lime' },
  { id: 'e14', day: 26, time: '15:00', title: '上线复盘',       meta: '项目组',              color: 'grey' },
  { id: 'e15', day: 28, time: '10:00', title: 'ERP 迁移启动会', meta: '恒远供应链',          color: 'blue' },
  { id: 'e16', day: 28, time: '14:00', title: '月度财务对账',   meta: '来金',                color: 'orange' },
  { id: 'e17', day: 28, time: '17:00', title: '增长实验结项',   meta: '橙子增长',            color: 'lime' },
];

// 14 条留言（user_id = 会话对象；from_me 表示当前登录者发出）
const M = (id, user_id, from_me, text, mins) => ({ id, user_id, from_me, text, created_at: mins });
const MESSAGES = [
  M('m1',  'u7', true,  '首页 hero 区的动效我今晚能出一版，你明早看下？', 320),
  M('m2',  'u7', false, '收到，我看一下', 315),
  M('m3',  'u4', false, '视觉规范 v2 评审卡在配色对比度，帮我确认下品牌绿值', 300),
  M('m4',  'u4', true,  '好的，没问题', 295),
  M('m5',  'u5', false, '数据中台指标口径文档更新了，麻烦同步给云图', 260),
  M('m6',  'u5', true,  '明白，稍后同步给你', 250),
  M('m7',  'u3', false, '多语言方案的 i18n key 命名规范定了吗？', 200),
  M('m8',  'u3', true,  '这个我来跟进', 190),
  M('m9',  'u8', false, '增长实验 A/B 结论客户认可了，准备结项', 150),
  M('m10', 'u8', true,  'OK，有进展随时说', 140),
  M('m11', 'u2', false, '本月报销单请在周五前提交', 100),
  M('m12', 'u2', true,  '收到，我看一下', 90),
  M('m13', 'u6', false, 'ERP 迁移风险表初稿发你了，缺实施资源评估', 40),
  M('m14', 'u6', true,  '好的，没问题', 30),
];

// MCP Token（明文只在生成时打印一次，库中存 scrypt hash）
const MCP_ADMIN_TOKEN = 'wb_mcp_admin_' + crypto.randomBytes(12).toString('hex');
const MCP_MEMBER_TOKEN = 'wb_mcp_member_' + crypto.randomBytes(12).toString('hex');
const MCP_TOKENS = [
  { id: 'tk1', name: 'Admin 协同 Token', token: MCP_ADMIN_TOKEN,  role: 'admin',  active: true },
  { id: 'tk2', name: 'Member 协同 Token', token: MCP_MEMBER_TOKEN, role: 'member', active: true },
];

/* ============ DDL ============ */
const TABLE_NAMES = ['wb_users', 'wb_clients', 'wb_settlements', 'wb_projects', 'wb_tasks', 'wb_events', 'wb_messages', 'wb_tracking', 'wb_mcp_tokens', 'wb_mcp_audit'];

const DDL = `
CREATE TABLE IF NOT EXISTS wb_users (
  id TEXT PRIMARY KEY, name TEXT, account TEXT UNIQUE, pwd_hash TEXT,
  title TEXT, role TEXT DEFAULT 'member', img INT DEFAULT 1, online BOOLEAN DEFAULT false,
  dingtalk_userid TEXT, dingtalk_name TEXT, dingtalk_jobno TEXT, dingtalk_unionid TEXT, dingtalk_mobile TEXT, dingtalk_openid TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS wb_clients (
  id TEXT PRIMARY KEY, name TEXT, contact TEXT, phone TEXT, email TEXT, industry TEXT,
  level TEXT, status TEXT, owner_id TEXT, address TEXT, note TEXT, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS wb_settlements (
  id TEXT PRIMARY KEY, client_id TEXT, project_id TEXT, amount NUMERIC(14,2) DEFAULT 0,
  received NUMERIC(14,2) DEFAULT 0, status TEXT, due_date TEXT, paid_at TEXT, invoice_no TEXT, note TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS wb_projects (
  id TEXT PRIMARY KEY, code TEXT, name TEXT, client_id TEXT, deadline TEXT, progress INT DEFAULT 0,
  highlight BOOLEAN DEFAULT false, members TEXT DEFAULT '[]', extra INT DEFAULT 0, total INT DEFAULT 0,
  done INT DEFAULT 0, overdue INT DEFAULT 0, days_left INT DEFAULT 0, status TEXT,
  contract_amount NUMERIC(14,2) DEFAULT 0, billing_status TEXT, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS wb_tasks (
  id TEXT PRIMARY KEY, title TEXT, project TEXT, owner_id TEXT, prio TEXT, due TEXT, due_date TEXT, start_date TEXT,
  overdue BOOLEAN DEFAULT false, done BOOLEAN DEFAULT false, dir TEXT, lane TEXT, tags TEXT DEFAULT '[]',
  sub TEXT, files INT DEFAULT 0, comments INT DEFAULT 0, highlight BOOLEAN DEFAULT false, start_day INT, end_day INT, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS wb_events (
  id TEXT PRIMARY KEY, day INT, date TEXT, time TEXT, title TEXT, meta TEXT, color TEXT
);
CREATE TABLE IF NOT EXISTS wb_messages (
  id TEXT PRIMARY KEY, user_id TEXT, from_me BOOLEAN DEFAULT false, text TEXT, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS wb_tracking (
  id BIGSERIAL PRIMARY KEY, user_id TEXT, event TEXT, detail TEXT, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS wb_mcp_tokens (
  id TEXT PRIMARY KEY, name TEXT, token_hash TEXT, role TEXT DEFAULT 'member', active BOOLEAN DEFAULT true,
  last_used_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS wb_mcp_audit (
  id BIGSERIAL PRIMARY KEY, actor TEXT, actor_role TEXT, tool TEXT, method TEXT, target_table TEXT,
  target_id TEXT, before_data TEXT, after_data TEXT, status TEXT, rollback_of BIGINT,
  created_at TIMESTAMPTZ DEFAULT now(), rolled_back_at TIMESTAMPTZ
);
`;

// RLS 平铺策略（无 DO 块）——必须排在种子 INSERT 之前
let RLS = '';
for (const t of TABLE_NAMES) {
  RLS += `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;\n`;
  RLS += `DROP POLICY IF EXISTS wb_all_${t} ON ${t};\n`;
  RLS += `CREATE POLICY wb_all_${t} ON ${t} FOR ALL TO public USING (true) WITH CHECK (true);\n`;
}

/* ============ 种子 INSERT ============ */
function insertRows(table, cols, rows) {
  if (!rows.length) return '';
  const vals = rows.map(r => '(' + cols.map(c => r[c]).join(', ') + ')').join(',\n  ');
  return `INSERT INTO ${table} (${cols.join(', ')}) VALUES\n  ${vals}\nON CONFLICT (id) DO NOTHING;\n`;
}

let SEED = '';
SEED += insertRows('wb_users',
  ['id', 'name', 'account', 'pwd_hash', 'title', 'role', 'img', 'online', 'dingtalk_userid', 'dingtalk_name', 'dingtalk_jobno'],
  USERS.map(u => ({ id: q(u.id), name: q(u.name), account: q(u.account), pwd_hash: q('[]'), title: q(u.title), role: q(u.role), img: u.img, online: u.online, dingtalk_userid: u.dt ? q(u.dt) : 'NULL', dingtalk_name: u.dtn ? q(u.dtn) : 'NULL', dingtalk_jobno: u.dtj ? q(u.dtj) : 'NULL' })));

SEED += insertRows('wb_clients',
  ['id', 'name', 'contact', 'phone', 'email', 'industry', 'level', 'status', 'owner_id', 'address', 'note'],
  CLIENTS.map(c => ({ id: q(c.id), name: q(c.name), contact: q(c.contact), phone: q(c.phone), email: q(c.email), industry: q(c.industry), level: q(c.level), status: q(c.status), owner_id: q(c.owner_id), address: q(c.address), note: q(c.note) })));

SEED += insertRows('wb_projects',
  ['id', 'code', 'name', 'client_id', 'deadline', 'progress', 'highlight', 'members', 'extra', 'total', 'done', 'overdue', 'days_left', 'status', 'contract_amount', 'billing_status'],
  PROJECTS.map(p => ({ id: q(p.id), code: q(p.code), name: q(p.name), client_id: q(p.client_id), deadline: q(p.deadline), progress: p.progress, highlight: p.highlight, members: j(p.members), extra: p.extra, total: p.total, done: p.done, overdue: p.overdue, days_left: p.days_left, status: q(p.status), contract_amount: p.contract_amount, billing_status: q(p.billing_status) })));

SEED += insertRows('wb_settlements',
  ['id', 'client_id', 'project_id', 'amount', 'received', 'status', 'due_date', 'paid_at', 'invoice_no', 'note'],
  SETTLEMENTS.map(s => ({ id: q(s.id), client_id: q(s.client_id), project_id: q(s.project_id), amount: s.amount, received: s.received, status: q(s.status), due_date: q(s.due_date), paid_at: q(s.paid_at), invoice_no: q(s.invoice_no), note: q(s.note) })));

SEED += insertRows('wb_tasks',
  ['id', 'title', 'project', 'owner_id', 'prio', 'due', 'overdue', 'done', 'dir', 'lane', 'tags', 'sub', 'files', 'comments', 'highlight'],
  TASKS.map(t => ({ id: q(t.id), title: q(t.title), project: q(t.project), owner_id: q(t.owner_id), prio: q(t.prio), due: q(t.due), overdue: t.overdue, done: t.done, dir: q(t.dir), lane: t.lane === null ? 'NULL' : q(t.lane), tags: j(t.tags), sub: q(t.sub), files: t.files, comments: t.comments, highlight: t.highlight })));

SEED += insertRows('wb_events',
  ['id', 'day', 'time', 'title', 'meta', 'color'],
  EVENTS.map(e => ({ id: q(e.id), day: e.day, time: q(e.time), title: q(e.title), meta: q(e.meta), color: q(e.color) })));

// messages：created_at 用 now() - interval 便于排序；这里用分钟数偏移
{
  const vals = MESSAGES.map(m => `(${q(m.id)}, ${q(m.user_id)}, ${m.from_me}, ${q(m.text)}, now() - interval '${m.created_at} minutes')`).join(',\n  ');
  SEED += `INSERT INTO wb_messages (id, user_id, from_me, text, created_at) VALUES\n  ${vals}\nON CONFLICT (id) DO NOTHING;\n`;
}

SEED += insertRows('wb_mcp_tokens',
  ['id', 'name', 'token_hash', 'role', 'active'],
  MCP_TOKENS.map(t => ({ id: q(t.id), name: q(t.name), token_hash: q(hashPw(t.token)), role: q(t.role), active: t.active })));

const SQL = `-- 项目协同工作台 migration（幂等：建表 + RLS 平铺策略 + scrypt 种子）
${DDL}
-- ===== RLS 策略（排在种子前）=====
${RLS}
-- ===== 种子数据 =====
${SEED}`;

fs.writeFileSync(__dirname + '/migration.sql', SQL, 'utf8');
console.log('migration.sql bytes:', Buffer.byteLength(SQL));
console.log('users:', USERS.length, 'clients:', CLIENTS.length, 'projects:', PROJECTS.length, 'settlements:', SETTLEMENTS.length, 'tasks:', TASKS.length, 'events:', EVENTS.length, 'messages:', MESSAGES.length);
console.log('---- MCP TOKENS (明文仅此次可见) ----');
console.log('ADMIN :', MCP_ADMIN_TOKEN);
console.log('MEMBER:', MCP_MEMBER_TOKEN);
