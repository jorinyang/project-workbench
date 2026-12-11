-- 项目协同工作台 migration（幂等：建表 + RLS 平铺策略 + scrypt 种子）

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
  id TEXT PRIMARY KEY, title TEXT, project TEXT, owner_id TEXT, prio TEXT, due TEXT,
  overdue BOOLEAN DEFAULT false, done BOOLEAN DEFAULT false, dir TEXT, lane TEXT, tags TEXT DEFAULT '[]',
  sub TEXT, files INT DEFAULT 0, comments INT DEFAULT 0, highlight BOOLEAN DEFAULT false, start_day INT, end_day INT, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS wb_events (
  id TEXT PRIMARY KEY, day INT, time TEXT, title TEXT, meta TEXT, color TEXT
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

-- ===== RLS 策略（排在种子前）=====
ALTER TABLE wb_users ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wb_all_wb_users ON wb_users;
CREATE POLICY wb_all_wb_users ON wb_users FOR ALL TO public USING (true) WITH CHECK (true);
ALTER TABLE wb_clients ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wb_all_wb_clients ON wb_clients;
CREATE POLICY wb_all_wb_clients ON wb_clients FOR ALL TO public USING (true) WITH CHECK (true);
ALTER TABLE wb_settlements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wb_all_wb_settlements ON wb_settlements;
CREATE POLICY wb_all_wb_settlements ON wb_settlements FOR ALL TO public USING (true) WITH CHECK (true);
ALTER TABLE wb_projects ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wb_all_wb_projects ON wb_projects;
CREATE POLICY wb_all_wb_projects ON wb_projects FOR ALL TO public USING (true) WITH CHECK (true);
ALTER TABLE wb_tasks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wb_all_wb_tasks ON wb_tasks;
CREATE POLICY wb_all_wb_tasks ON wb_tasks FOR ALL TO public USING (true) WITH CHECK (true);
ALTER TABLE wb_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wb_all_wb_events ON wb_events;
CREATE POLICY wb_all_wb_events ON wb_events FOR ALL TO public USING (true) WITH CHECK (true);
ALTER TABLE wb_messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wb_all_wb_messages ON wb_messages;
CREATE POLICY wb_all_wb_messages ON wb_messages FOR ALL TO public USING (true) WITH CHECK (true);
ALTER TABLE wb_tracking ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wb_all_wb_tracking ON wb_tracking;
CREATE POLICY wb_all_wb_tracking ON wb_tracking FOR ALL TO public USING (true) WITH CHECK (true);
ALTER TABLE wb_mcp_tokens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wb_all_wb_mcp_tokens ON wb_mcp_tokens;
CREATE POLICY wb_all_wb_mcp_tokens ON wb_mcp_tokens FOR ALL TO public USING (true) WITH CHECK (true);
ALTER TABLE wb_mcp_audit ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wb_all_wb_mcp_audit ON wb_mcp_audit;
CREATE POLICY wb_all_wb_mcp_audit ON wb_mcp_audit FOR ALL TO public USING (true) WITH CHECK (true);

-- ===== 种子数据 =====
INSERT INTO wb_users (id, name, account, pwd_hash, title, role, img, online, dingtalk_userid, dingtalk_name, dingtalk_jobno) VALUES
  ('u1', '月夜', 'yueye', '[]', '技术负责人', 'admin', 12, true, '1062695814-580275369', '杨瑒(月夜)', NULL),
  ('u2', '来金', 'laijin', '[]', '行政/财务', 'member', 47, true, '0652634243857868', '来金', '0652634243857868'),
  ('u3', '张巍', 'zhangwei', '[]', '技术工程师/讲师', 'member', 33, false, '01091432778925', '张巍', '01091432778925'),
  ('u4', '木兰', 'mulan', '[]', '业务决策者/讲师', 'admin', 15, true, '026803501757145624', '冯杰楠【木兰】', '026803501757145624'),
  ('u5', '夏花', 'xiahua', '[]', '业务中台/讲师', 'admin', 68, true, '544238281956991471', '夏靖婷【夏花】', '544238281956991471'),
  ('u6', '子枝', 'zizhi', '[]', '实施工程师', 'member', 51, false, '0131343522661139035993', '张龙飞（子枝）', '0131343522661139035993'),
  ('u7', '桃花', 'taohua', '[]', '技术工程师/讲师', 'member', 60, true, '2311255510860878', '桃花', '2311255510860878'),
  ('u8', '姜力', 'jiangli', '[]', '业务合伙人/讲师', 'member', 26, false, '013567435865996', 'Any', '013567435865996')
ON CONFLICT (id) DO NOTHING;
INSERT INTO wb_clients (id, name, contact, phone, email, industry, level, status, owner_id, address, note) VALUES
  ('c1', '星澜科技', '王海涛', '13800001111', 'wang@xinglan.com', '互联网', 'A', '签约', 'u4', '杭州市西湖区文三路 100 号', '战略客户，官网+中台双线合作'),
  ('c2', '云图数据', '李梦琪', '13800002222', 'li@yuntu.io', '大数据', 'A', '签约', 'u5', '上海市浦东新区张江路 88 号', 'Q3 数据中台项目'),
  ('c3', '橙子增长', '陈昊', '13800003333', 'chen@chengzi.cn', '营销增长', 'B', '签约', 'u8', '深圳市南山区科技园 5 栋', '用户增长实验合作'),
  ('c4', '恒远供应链', '赵国强', '13800004444', 'zhao@hengyuan.com', '供应链', 'B', '潜在', 'u4', '苏州市工业园区星湖街 218 号', 'ERP 迁移意向，待启动')
ON CONFLICT (id) DO NOTHING;
INSERT INTO wb_projects (id, code, name, client_id, deadline, progress, highlight, members, extra, total, done, overdue, days_left, status, contract_amount, billing_status) VALUES
  ('p1', 'WEB', '品牌官网改版', 'c1', '8月26日', 64, true, '["u3","u4","u5"]', 4, 42, 27, 3, 8, '进行中', 480000, '部分回款'),
  ('p2', 'DATA', 'Q3 数据中台', 'c2', '9月12日', 38, false, '["u5","u7"]', 2, 30, 11, 1, 18, '进行中', 620000, '待回款'),
  ('p3', 'GROW', '用户增长实验', 'c3', '8月30日', 71, false, '["u8","u5"]', 1, 24, 17, 0, 12, '进行中', 260000, '已结清'),
  ('p4', 'ERP', '供应链系统迁移', 'c4', '10月18日', 22, false, '["u3","u6"]', 3, 36, 8, 2, 54, '进行中', 890000, '未结算')
ON CONFLICT (id) DO NOTHING;
INSERT INTO wb_settlements (id, client_id, project_id, amount, received, status, due_date, paid_at, invoice_no, note) VALUES
  ('s1', 'c1', 'p1', 480000, 200000, '部分回款', '8月30日', '8月10日', 'INV-2026-0801', '首付款已到账，尾款验收后结'),
  ('s2', 'c1', 'p1', 120000, 0, '逾期', '8月15日', '', 'INV-2026-0788', '设计增补款，客户走款流程延迟'),
  ('s3', 'c2', 'p2', 620000, 0, '待回款', '9月20日', '', '', '合同已签，首款待项目启动'),
  ('s4', 'c3', 'p3', 260000, 260000, '已结清', '8月05日', '8月05日', 'INV-2026-0760', '一次性结清'),
  ('s5', 'c4', 'p4', 890000, 0, '未开始', '10月30日', '', '', 'ERP 迁移待启动，暂无回款计划')
ON CONFLICT (id) DO NOTHING;
INSERT INTO wb_tasks (id, title, project, owner_id, prio, due, overdue, done, dir, lane, tags, sub, files, comments, highlight) VALUES
  ('t1', '首页视觉稿 v3 定稿', 'p1', 'u7', 'P0', '8月20日', true, false, '设计', NULL, '["视觉","官网"]', '3/5', 2, 4, true),
  ('t2', '多语言方案调研', 'p1', 'u3', 'P1', '8月22日', false, false, '前端', NULL, '["i18n"]', '1/4', 1, 2, false),
  ('t3', '首页动效开发', 'p1', 'u7', 'P0', '8月24日', false, false, '前端', NULL, '["动效"]', '2/6', 3, 5, true),
  ('t4', '品牌手册终稿校对', 'p1', 'u4', 'P2', '8月21日', false, true, '内容', NULL, '["品牌"]', '5/5', 1, 0, false),
  ('t5', '数据中台指标口径对齐', 'p2', 'u5', 'P0', '8月25日', false, false, '数据', NULL, '["指标"]', '2/3', 2, 6, false),
  ('t6', '中台数据源接入清单', 'p2', 'u5', 'P1', '8月28日', false, false, '数据', NULL, '["接入"]', '0/8', 1, 1, false),
  ('t7', '增长实验 A/B 结论复盘', 'p3', 'u8', 'P1', '8月19日', true, false, '增长', NULL, '["A/B"]', '4/4', 2, 3, false),
  ('t8', '增长落地页文案优化', 'p3', 'u5', 'P2', '8月23日', false, true, '增长', NULL, '["文案"]', '3/3', 0, 1, false),
  ('t9', 'ERP 迁移风险评估表', 'p4', 'u6', 'P0', '8月26日', false, false, '实施', NULL, '["风险"]', '1/5', 2, 2, false),
  ('t10', '供应链数据清洗脚本', 'p4', 'u3', 'P1', '9月02日', false, false, '实施', NULL, '["脚本"]', '0/6', 1, 0, false),
  ('t11', '本月报销单整理', '', 'u2', 'P2', '8月30日', false, false, '行政', NULL, '["财务"]', '2/2', 1, 0, false),
  ('t12', '团队周会纪要归档', '', 'u2', 'P2', '8月18日', false, true, '行政', NULL, '["会议"]', '1/1', 1, 0, false),
  ('t13', '客户回访计划排期', 'p1', 'u4', 'P1', '8月21日', false, false, '业务', NULL, '["回访"]', '0/4', 0, 2, false),
  ('t14', '官网案例配图整理', 'p1', 'u7', 'P2', '8月27日', false, false, '设计', NULL, '["素材"]', '3/6', 2, 1, false),
  ('t15', '中台权限模型设计', 'p2', 'u7', 'P0', '8月29日', false, false, '数据', NULL, '["权限"]', '1/3', 1, 4, false),
  ('t16', '讲师课件 v2 更新', '', 'u3', 'P1', '8月24日', false, false, '培训', NULL, '["课件"]', '2/5', 1, 0, false),
  ('t17', '增长渠道投放复盘', 'p3', 'u7', 'P2', '8月22日', false, true, '增长', NULL, '["投放"]', '4/4', 0, 1, false),
  ('k1', '多语言方案调研', 'p1', 'u3', 'P1', '8月22日', false, false, '前端', 'todo', '["i18n"]', '1/4', 1, 2, false),
  ('k2', '首页 hero 区重构', 'p1', 'u7', 'P0', '8月23日', false, false, '前端', 'todo', '["重构"]', '0/5', 2, 1, false),
  ('k3', '响应式断点适配', 'p1', 'u6', 'P2', '8月25日', false, false, '前端', 'todo', '["适配"]', '0/3', 0, 0, false),
  ('k4', '首页动效开发', 'p1', 'u7', 'P0', '8月24日', false, false, '前端', 'doing', '["动效"]', '2/6', 3, 5, true),
  ('k5', 'CMS 内容模型接入', 'p1', 'u3', 'P1', '8月26日', false, false, '后端', 'doing', '["CMS"]', '1/4', 1, 2, false),
  ('k6', '视觉规范 v2 评审', 'p1', 'u4', 'P0', '8月19日', true, false, '设计', 'review', '["规范"]', '2/2', 2, 6, true),
  ('k7', '首页视觉稿 v1', 'p1', 'u3', 'P2', '8月16日', false, true, '设计', 'done', '["视觉"]', '5/5', 1, 0, false),
  ('k8', '首页视觉稿 v2', 'p1', 'u5', 'P1', '8月18日', false, true, '设计', 'done', '["视觉"]', '5/5', 1, 2, false),
  ('k9', '首页视觉稿 v3', 'p1', 'u7', 'P0', '8月20日', true, false, '设计', 'review', '["视觉"]', '3/5', 2, 4, true),
  ('k10', '导航交互原型', 'p1', 'u5', 'P1', '8月21日', false, false, '设计', 'doing', '["交互"]', '2/3', 1, 1, false)
ON CONFLICT (id) DO NOTHING;
INSERT INTO wb_events (id, day, time, title, meta, color) VALUES
  ('e1', 18, '10:00', '产品评审', '六人参与 · 会议室 A', 'blue'),
  ('e2', 18, '14:30', '官网视觉走查', '设计 + 前端', 'lime'),
  ('e3', 19, '09:30', '数据口径对齐会', '云图数据 · 线上', 'blue'),
  ('e4', 19, '16:00', '增长实验复盘', '橙子增长', 'orange'),
  ('e5', 20, '11:00', '首页稿 v3 定稿', '星澜科技', 'lime'),
  ('e6', 20, '15:00', '周会', '全员 · 会议室 B', 'grey'),
  ('e7', 21, '10:00', '上线评审', '里程碑 · 官网改版', 'orange'),
  ('e8', 21, '14:00', '客户回访', '星澜科技 王海涛', 'blue'),
  ('e9', 22, '09:00', '多语言方案评审', '前端组', 'grey'),
  ('e10', 22, '13:30', '讲师备课', '桃花 / 木兰', 'lime'),
  ('e11', 25, '10:30', '中台指标评审', '云图数据', 'blue'),
  ('e12', 25, '16:30', '风险评估讨论', '恒远供应链', 'orange'),
  ('e13', 26, '09:00', '正式上线', '里程碑 · 官网改版', 'lime'),
  ('e14', 26, '15:00', '上线复盘', '项目组', 'grey'),
  ('e15', 28, '10:00', 'ERP 迁移启动会', '恒远供应链', 'blue'),
  ('e16', 28, '14:00', '月度财务对账', '来金', 'orange'),
  ('e17', 28, '17:00', '增长实验结项', '橙子增长', 'lime')
ON CONFLICT (id) DO NOTHING;
INSERT INTO wb_messages (id, user_id, from_me, text, created_at) VALUES
  ('m1', 'u7', true, '首页 hero 区的动效我今晚能出一版，你明早看下？', now() - interval '320 minutes'),
  ('m2', 'u7', false, '收到，我看一下', now() - interval '315 minutes'),
  ('m3', 'u4', false, '视觉规范 v2 评审卡在配色对比度，帮我确认下品牌绿值', now() - interval '300 minutes'),
  ('m4', 'u4', true, '好的，没问题', now() - interval '295 minutes'),
  ('m5', 'u5', false, '数据中台指标口径文档更新了，麻烦同步给云图', now() - interval '260 minutes'),
  ('m6', 'u5', true, '明白，稍后同步给你', now() - interval '250 minutes'),
  ('m7', 'u3', false, '多语言方案的 i18n key 命名规范定了吗？', now() - interval '200 minutes'),
  ('m8', 'u3', true, '这个我来跟进', now() - interval '190 minutes'),
  ('m9', 'u8', false, '增长实验 A/B 结论客户认可了，准备结项', now() - interval '150 minutes'),
  ('m10', 'u8', true, 'OK，有进展随时说', now() - interval '140 minutes'),
  ('m11', 'u2', false, '本月报销单请在周五前提交', now() - interval '100 minutes'),
  ('m12', 'u2', true, '收到，我看一下', now() - interval '90 minutes'),
  ('m13', 'u6', false, 'ERP 迁移风险表初稿发你了，缺实施资源评估', now() - interval '40 minutes'),
  ('m14', 'u6', true, '好的，没问题', now() - interval '30 minutes')
ON CONFLICT (id) DO NOTHING;
INSERT INTO wb_mcp_tokens (id, name, token_hash, role, active) VALUES
  ('tk1', 'Admin 协同 Token', '076a05a3645d0a121b2fec829d90b048:169ef311ba52eb0cec8c09f2f704907572ea2172637dbd28e6d882dce1c311ec2ab8c67b889feed903cb416cd883fff786fd35e046b76fc0766ed5a0be5b0b8f', 'admin', true),
  ('tk2', 'Member 协同 Token', 'f3b383654eb1bb8855d873a67a6713d4:faf58aa60b94f2a269cffe15f2b2948f7f6802cda934cb977ab456b0a90cf726d5e241c7f9d63f40f55f1e4a9c2473dd9a3db710d3b1d96fcf4d6af365dd28d1', 'member', true)
ON CONFLICT (id) DO NOTHING;
