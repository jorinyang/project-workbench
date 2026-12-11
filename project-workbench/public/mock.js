// mock.js —— 服务端 bootstrap 拉取失败时的本地演示兜底数据（结构与 /api/bootstrap 一致）
window.MOCK = {
  me: { id: 'u1', name: '月夜', account: 'yueye', title: '技术负责人', role: 'admin', img: 12 },
  allowed_views: ['overview', 'clients', 'projects', 'calendar', 'tasks', 'members', 'insights', 'settings', 'admin'],
  members: [
    { id: 'u1', name: '月夜', account: 'yueye', title: '技术负责人', role: 'admin', img: 12, online: true },
    { id: 'u2', name: '来金', account: 'laijin', title: '行政/财务', role: 'member', img: 47, online: true },
    { id: 'u3', name: '张巍', account: 'zhangwei', title: '技术工程师/讲师', role: 'member', img: 33, online: false },
    { id: 'u4', name: '木兰', account: 'mulan', title: '业务决策者/讲师', role: 'member', img: 15, online: true },
    { id: 'u5', name: '夏花', account: 'xiahua', title: '业务中台/讲师', role: 'member', img: 68, online: true },
    { id: 'u6', name: '子枝', account: 'zizhi', title: '实施工程师', role: 'member', img: 51, online: false },
    { id: 'u7', name: '桃花', account: 'taohua', title: '技术工程师/讲师', role: 'member', img: 60, online: true },
    { id: 'u8', name: '姜力', account: 'jiangli', title: '业务合伙人/讲师', role: 'member', img: 26, online: false }
  ],
  clients: [
    { id: 'c1', name: '星澜科技', contact: '王海涛', phone: '13800001111', email: 'wang@xinglan.com', industry: '互联网', level: 'A', status: '签约', owner_id: 'u4', address: '杭州市西湖区文三路 100 号', note: '战略客户' },
    { id: 'c2', name: '云图数据', contact: '李梦琪', phone: '13800002222', email: 'li@yuntu.io', industry: '大数据', level: 'A', status: '签约', owner_id: 'u5', address: '上海市浦东新区张江路 88 号', note: 'Q3 数据中台' },
    { id: 'c3', name: '橙子增长', contact: '陈昊', phone: '13800003333', email: 'chen@chengzi.cn', industry: '营销增长', level: 'B', status: '签约', owner_id: 'u8', address: '深圳市南山区科技园 5 栋', note: '增长实验' },
    { id: 'c4', name: '恒远供应链', contact: '赵国强', phone: '13800004444', email: 'zhao@hengyuan.com', industry: '供应链', level: 'B', status: '潜在', owner_id: 'u4', address: '苏州市工业园区星湖街 218 号', note: 'ERP 迁移意向' }
  ],
  projects: [
    { id: 'p1', code: 'WEB', name: '品牌官网改版', client_id: 'c1', deadline: '8月26日', progress: 64, highlight: true, members: ['u3', 'u4', 'u5'], extra: 4, total: 42, done: 27, overdue: 3, days_left: 8, status: '进行中', contract_amount: 480000, billing_status: '部分回款' },
    { id: 'p2', code: 'DATA', name: 'Q3 数据中台', client_id: 'c2', deadline: '9月12日', progress: 38, highlight: false, members: ['u5', 'u7'], extra: 2, total: 30, done: 11, overdue: 1, days_left: 18, status: '进行中', contract_amount: 620000, billing_status: '待回款' },
    { id: 'p3', code: 'GROW', name: '用户增长实验', client_id: 'c3', deadline: '8月30日', progress: 71, highlight: false, members: ['u8', 'u5'], extra: 1, total: 24, done: 17, overdue: 0, days_left: 12, status: '进行中', contract_amount: 260000, billing_status: '已结清' },
    { id: 'p4', code: 'ERP', name: '供应链系统迁移', client_id: 'c4', deadline: '10月18日', progress: 22, highlight: false, members: ['u3', 'u6'], extra: 3, total: 36, done: 8, overdue: 2, days_left: 54, status: '进行中', contract_amount: 890000, billing_status: '未结算' }
  ],
  settlements: [
    { id: 's1', client_id: 'c1', project_id: 'p1', amount: 480000, received: 200000, status: '部分回款', due_date: '8月30日', paid_at: '8月10日', invoice_no: 'INV-2026-0801', note: '首付款已到账' },
    { id: 's2', client_id: 'c1', project_id: 'p1', amount: 120000, received: 0, status: '逾期', due_date: '8月15日', paid_at: '', invoice_no: 'INV-2026-0788', note: '设计增补款延迟' },
    { id: 's3', client_id: 'c2', project_id: 'p2', amount: 620000, received: 0, status: '待回款', due_date: '9月20日', paid_at: '', invoice_no: '', note: '首款待启动' },
    { id: 's4', client_id: 'c3', project_id: 'p3', amount: 260000, received: 260000, status: '已结清', due_date: '8月05日', paid_at: '8月05日', invoice_no: 'INV-2026-0760', note: '一次性结清' },
    { id: 's5', client_id: 'c4', project_id: 'p4', amount: 890000, received: 0, status: '未开始', due_date: '10月30日', paid_at: '', invoice_no: '', note: '待启动' }
  ],
  tasks: [
    { id: 't1', title: '首页视觉稿 v3 定稿', project: 'p1', owner_id: 'u7', prio: 'P0', due: '8月20日', overdue: true, done: false, dir: '设计', lane: null, tags: ['视觉', '官网'], sub: '3/5', files: 2, comments: 4, highlight: true },
    { id: 't2', title: '多语言方案调研', project: 'p1', owner_id: 'u3', prio: 'P1', due: '8月22日', overdue: false, done: false, dir: '前端', lane: null, tags: ['i18n'], sub: '1/4', files: 1, comments: 2, highlight: false },
    { id: 't3', title: '首页动效开发', project: 'p1', owner_id: 'u7', prio: 'P0', due: '8月24日', overdue: false, done: false, dir: '前端', lane: null, tags: ['动效'], sub: '2/6', files: 3, comments: 5, highlight: true },
    { id: 't5', title: '数据中台指标口径对齐', project: 'p2', owner_id: 'u5', prio: 'P0', due: '8月25日', overdue: false, done: false, dir: '数据', lane: null, tags: ['指标'], sub: '2/3', files: 2, comments: 6, highlight: false },
    { id: 't9', title: 'ERP 迁移风险评估表', project: 'p4', owner_id: 'u6', prio: 'P0', due: '8月26日', overdue: false, done: false, dir: '实施', lane: null, tags: ['风险'], sub: '1/5', files: 2, comments: 2, highlight: false },
    { id: 'k4', title: '首页动效开发', project: 'p1', owner_id: 'u7', prio: 'P0', due: '8月24日', overdue: false, done: false, dir: '前端', lane: 'doing', tags: ['动效'], sub: '2/6', files: 3, comments: 5, highlight: true },
    { id: 'k6', title: '视觉规范 v2 评审', project: 'p1', owner_id: 'u4', prio: 'P0', due: '8月19日', overdue: true, done: false, dir: '设计', lane: 'review', tags: ['规范'], sub: '2/2', files: 2, comments: 6, highlight: true },
    { id: 'k1', title: '多语言方案调研', project: 'p1', owner_id: 'u3', prio: 'P1', due: '8月22日', overdue: false, done: false, dir: '前端', lane: 'todo', tags: ['i18n'], sub: '1/4', files: 1, comments: 2, highlight: false }
  ],
  kanbanCards: [
    { id: 'k1', title: '多语言方案调研', project: 'p1', owner_id: 'u3', prio: 'P1', due: '8月22日', overdue: false, done: false, dir: '前端', lane: 'todo', tags: ['i18n'], sub: '1/4', files: 1, comments: 2, highlight: false },
    { id: 'k2', title: '首页 hero 区重构', project: 'p1', owner_id: 'u7', prio: 'P0', due: '8月23日', overdue: false, done: false, dir: '前端', lane: 'todo', tags: ['重构'], sub: '0/5', files: 2, comments: 1, highlight: false },
    { id: 'k3', title: '响应式断点适配', project: 'p1', owner_id: 'u6', prio: 'P2', due: '8月25日', overdue: false, done: false, dir: '前端', lane: 'todo', tags: ['适配'], sub: '0/3', files: 0, comments: 0, highlight: false },
    { id: 'k4', title: '首页动效开发', project: 'p1', owner_id: 'u7', prio: 'P0', due: '8月24日', overdue: false, done: false, dir: '前端', lane: 'doing', tags: ['动效'], sub: '2/6', files: 3, comments: 5, highlight: true },
    { id: 'k5', title: 'CMS 内容模型接入', project: 'p1', owner_id: 'u3', prio: 'P1', due: '8月26日', overdue: false, done: false, dir: '后端', lane: 'doing', tags: ['CMS'], sub: '1/4', files: 1, comments: 2, highlight: false },
    { id: 'k10', title: '导航交互原型', project: 'p1', owner_id: 'u5', prio: 'P1', due: '8月21日', overdue: false, done: false, dir: '设计', lane: 'doing', tags: ['交互'], sub: '2/3', files: 1, comments: 1, highlight: false },
    { id: 'k6', title: '视觉规范 v2 评审', project: 'p1', owner_id: 'u4', prio: 'P0', due: '8月19日', overdue: true, done: false, dir: '设计', lane: 'review', tags: ['规范'], sub: '2/2', files: 2, comments: 6, highlight: true },
    { id: 'k9', title: '首页视觉稿 v3', project: 'p1', owner_id: 'u7', prio: 'P0', due: '8月20日', overdue: true, done: false, dir: '设计', lane: 'review', tags: ['视觉'], sub: '3/5', files: 2, comments: 4, highlight: true },
    { id: 'k7', title: '首页视觉稿 v1', project: 'p1', owner_id: 'u3', prio: 'P2', due: '8月16日', overdue: false, done: true, dir: '设计', lane: 'done', tags: ['视觉'], sub: '5/5', files: 1, comments: 0, highlight: false },
    { id: 'k8', title: '首页视觉稿 v2', project: 'p1', owner_id: 'u5', prio: 'P1', due: '8月18日', overdue: false, done: true, dir: '设计', lane: 'done', tags: ['视觉'], sub: '5/5', files: 1, comments: 2, highlight: false }
  ],
  events: [
    { id: 'e1', day: 18, time: '10:00', title: '产品评审', meta: '六人参与 · 会议室 A', color: 'blue' },
    { id: 'e2', day: 18, time: '14:30', title: '官网视觉走查', meta: '设计 + 前端', color: 'lime' },
    { id: 'e7', day: 21, time: '10:00', title: '上线评审', meta: '里程碑 · 官网改版', color: 'orange' },
    { id: 'e13', day: 26, time: '09:00', title: '正式上线', meta: '里程碑 · 官网改版', color: 'lime' },
    { id: 'e15', day: 28, time: '10:00', title: 'ERP 迁移启动会', meta: '恒远供应链', color: 'blue' }
  ],
  milestones: [{ day: 21, title: '上线评审', color: 'orange' }, { day: 26, title: '正式上线', color: 'lime' }],
  messages: [
    { id: 'm1', user_id: 'u7', from_me: true, text: '首页 hero 区的动效我今晚能出一版，你明早看下？' },
    { id: 'm2', user_id: 'u7', from_me: false, text: '收到，我看一下' }
  ],
  docs: [],
  metrics: {
    tasksDone: 187, weekGoal: 180, doneSeries: [7, 12, 10, 14, 13, 17, 11, 19, 15, 22, 32, 15],
    helps: 2940, helpReplied: [40, 55, 48, 62, 70, 58, 66, 74, 68, 80, 92, 78], helpPending: [12, 18, 15, 20, 22, 19, 24, 26, 21, 28, 30, 25],
    replySpeed: '1h24min', avgSpeed: '1h31min', onTime: '86%', overdueCount: 2, weekBars: [32, 41, 38, 47, 52, 44, 58, 61],
    signedClients: 4, pendingAmount: 900000, receivedAmount: 460000, overdueSettle: 1,
    greeting: '本周 12 项待推进，2 项已逾期', myOpen: 12, myOverdue: 2,
    load: [
      { id: 'u7', name: '桃花', img: 60, title: '技术工程师/讲师', online: true, tasks: 8, open: 6, load: 96 },
      { id: 'u3', name: '张巍', img: 33, title: '技术工程师/讲师', online: false, tasks: 5, open: 4, load: 78 },
      { id: 'u5', name: '夏花', img: 68, title: '业务中台/讲师', online: true, tasks: 5, open: 3, load: 66 },
      { id: 'u4', name: '木兰', img: 15, title: '业务决策者/讲师', online: true, tasks: 3, open: 2, load: 54 },
      { id: 'u6', name: '子枝', img: 51, title: '实施工程师', online: false, tasks: 2, open: 2, load: 54 }
    ]
  },
  notifications: [
    { id: 'n1', text: '视觉规范 v2 评审已逾期，需你确认', time: '10 分钟前', type: 'overdue' },
    { id: 'n2', text: '星澜科技 INV-2026-0788 结算已逾期', time: '1 小时前', type: 'settle' },
    { id: 'n3', text: '桃花 提交了首页动效开发的新版本', time: '3 小时前', type: 'task' }
  ],
  autoReplies: ['收到，我看一下', '好的，没问题', '明白，稍后同步给你', '这个我来跟进', 'OK，有进展随时说'],
  mcpAudits: [], mcpTokens: []
};
