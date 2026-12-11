// app.js —— 项目协同工作台前端逻辑（零依赖）
(function () {
'use strict';
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const NEED_LEAD = '该操作需要部门负责人权限，请联系管理员';
const NOW = new Date();
const TODAY = NOW.getDate(), YEAR = NOW.getFullYear(), MONTH = NOW.getMonth() + 1; // 今天就是真今天，日历默认落在当天所在月份
const AVC = ['#CBF74E', '#3355FF', '#FF7A3D', '#4ADE80', '#8ea2ff', '#F472B6', '#22D3EE', '#FBBF24'];
// 附件数和评论数按新表算，不再用任务行里那两个老数字列（那列是演示数据时代留下的，没人再写）
const tStat = t => ({
  files: (WB.data.taskFiles || []).filter(f => f.task_id === t.id).length,
  comments: (WB.data.taskComments || []).filter(c => c.task_id === t.id).length,
});
const WB = window.WB = {
  data: null, me: null, view: 'overview', demo: false,
  projFilter: 'all', taskView: 'list', clientView: 'card',
  filters: { status: '', level: '', owner: '', q: '' },
  tfilters: { project: '', owner: '', prio: '' },
  selDay: TODAY, calDay: TODAY, calY: YEAR, calM: MONTH, adminTab: 'wb_users', mcpFilter: { tool: '', target_table: '', actor: '' },
  tourStep: 0, cmdIdx: 0, cmdItems: [],
};

/* ---------- 基础工具 ---------- */
// 头像优先级：钉钉头像（avatar_url）> 占位头像（i.pravatar.cc?img=N）> 首字母圆圈
function avHtml(m, size) {
  size = size || 34;
  const img = (m && m.img) || 1;
  const name = (m && m.name) || '?';
  const ding = (m && m.avatar_url) || '';
  const src = ding || `https://i.pravatar.cc/80?img=${img}`;
  return `<img class="av" data-name="${esc(name)}" data-img="${img}" data-ding="${ding ? 1 : 0}" src="${esc(src)}" style="width:${size}px;height:${size}px;object-fit:cover" alt="${esc(name)}">`;
}
function fixAv(root) {
  $$('img.av', root || document).forEach(im => {
    if (im.dataset.fixed) return; im.dataset.fixed = '1';
    im.addEventListener('error', () => {
      // 第一层回退：钉钉头像挂了 → 换占位头像（钉钉的图片地址有有效期，过期是常态）
      if (im.dataset.ding === '1' && im.dataset.fallback !== '1') {
        im.dataset.fallback = '1';
        im.src = `https://i.pravatar.cc/80?img=${im.dataset.img || 1}`;
        return;
      }
      // 第二层回退：占位头像也挂了（比如离线）→ 用首字母圆圈
      const n = im.dataset.name || '?'; const idx = im.dataset.img || 1;
      const c = AVC[String(n).charCodeAt(0) % AVC.length];
      const sp = document.createElement('span');
      sp.className = 'av'; sp.textContent = n.slice(0, 1);
      sp.style.cssText = `width:${im.style.width};height:${im.style.height};display:inline-grid;place-items:center;background:${c}22;color:${c};font-weight:700;font-size:13px`;
      im.replaceWith(sp);
    });
  });
}
const memberById = id => (WB.data.members || []).find(m => m.id === id) || { name: id, img: 1 };
const clientById = id => (WB.data.clients || []).find(c => c.id === id) || {};
const projectById = id => (WB.data.projects || []).find(p => p.id === id) || {};
const money = n => '¥' + Number(n || 0).toLocaleString('zh-CN');
const isAdmin = () => WB.me && WB.me.role === 'admin';
const can = p => (WB.me && WB.me.role === 'admin') || (((WB.data && WB.data.perms) || (WB.me && WB.me.perms) || []).includes(p));
WB.can = can;

function toast(msg, kind) {
  const t = document.createElement('div');
  t.className = 'toast ' + (kind || ''); t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = '.3s'; setTimeout(() => t.remove(), 300); }, 2600);
}
async function api(path, opts) {
  opts = opts || {};
  const res = await fetch(path, Object.assign({ credentials: 'same-origin', headers: { 'Content-Type': 'application/json' } }, opts,
    { body: opts.body ? JSON.stringify(opts.body) : undefined }));
  let j = null; try { j = await res.json(); } catch (e) { j = null; }
  if (!res.ok || (j && j.ok === false)) { const err = new Error((j && j.error) || ('HTTP ' + res.status)); err.status = res.status; throw err; }
  return j ? j.data : null;
}
function track(event, detail) { try { api('/api/track', { method: 'POST', body: { event, detail: detail || '' } }); } catch (e) {} }
function sparkline(series, color, w, h) {
  w = w || 120; h = h || 44;
  const mx = Math.max.apply(null, series), mn = Math.min.apply(null, series);
  const pts = series.map((v, i) => {
    const x = (i / (series.length - 1)) * w;
    const y = h - ((v - mn) / (mx - mn || 1)) * (h - 6) - 3;
    return x.toFixed(1) + ',' + y.toFixed(1);
  });
  return `<svg class="sparkline" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><polyline points="0,${h} ${pts.join(' ')} ${w},${h}" fill="${color}18" stroke="none"/></svg>`;
}
const statusTag = s => {
  const map = { '已结清': 't-green', '部分回款': 't-blue', '待回款': 't-orange', '逾期': 't-red', '未开始': 't-grey', '未结算': 't-grey', '签约': 't-green', '潜在': 't-blue', '暂停': 't-grey', '流失': 't-red', '已对齐': 't-green', '评审中': 't-orange' };
  return `<span class="tag ${map[s] || 't-grey'}">${esc(s)}</span>`;
};

/* ---------- 弹窗 / 抽屉 ---------- */
function modal(title, bodyHtml, footHtml, wide) {
  closeModal();
  const m = document.createElement('div'); m.className = 'mask'; m.id = 'mask';
  m.innerHTML = `<div class="modal ${wide ? 'wide' : ''}"><div class="modal-h"><h3>${esc(title)}</h3><button class="x" onclick="WB.closeModal()">✕</button></div><div class="modal-b">${bodyHtml}</div>${footHtml ? `<div class="modal-f">${footHtml}</div>` : ''}</div>`;
  m.addEventListener('click', e => { if (e.target === m) closeModal(); });
  $('#modal-root').appendChild(m); fixAv(m); return m;
}
function closeModal() { const m = $('#mask'); if (m) m.remove(); }
WB.closeModal = closeModal;

/* ---------- 认证流程 ---------- */
// 钉钉授权页在钉钉自己的域名上，它卡住时浏览器不会回传任何信息，页面就一直停在「登录中」，
// 用户也不知道能干什么。所以这里做三件事：把每一步上报给服务端（否则事后查不到线索）、
// 在钉钉内置浏览器里给出明确出路、超时后给出可操作的提示而不是无声等待。
function dtBeacon(step, note) {
  try {
    fetch('/auth/dingtalk/beacon', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ step, note: note || '' }) }).catch(() => {});
  } catch (e) {}
}
WB.copyText = txt => {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(txt); return true; }
    const ta = document.createElement('textarea'); ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); return true;
  } catch (e) { return false; }
};
// 走网页授权页。带看门狗：如果用户从钉钉那页退回来、授权其实没走完，
// 就把「一直转圈」变成一段能照着做的说明。
WB.dtGoOAuth = function (fromClient, lock) {
  const box = $('#dt-login-status'), label = $('#dt-login-label'), home = location.origin;
  const show = html => { if (box) { box.classList.remove('hidden'); box.innerHTML = html; } };
  if (label) label.textContent = '正在前往钉钉授权…';
  show('正在跳转到钉钉授权页…如果 15 秒后还停在钉钉的页面上，说明授权没有走完。');
  setTimeout(function () {
    if (document.hidden || ($('#app') && !$('#app').classList.contains('hidden'))) return;
    dtBeacon('超时未返回', fromClient ? '客户端内网页授权' : '浏览器网页授权');
    if (label) label.textContent = '钉钉登录';
    show('<b>还没回来？</b>授权没走完通常是这几种情况：<br>' +
      '1. 钉钉提示「请用所属组织的账号进行登录」—— 登录页被切成了「企业账号登录」模式，而你的钉钉是手机号注册的个人账号。点下面「重新登录」走默认的手机账号模式<br>' +
      '2. 钉钉应用的「可见范围」没有包含你 —— 请联系管理员在钉钉开放平台把「OSS免登」设成全员可见<br>' +
      '3. 你在钉钉内置浏览器里 —— 请改用电脑浏览器打开 <span style="color:var(--ink3)">' + esc(home) + '</span><br><br>' +
      '<button class="btn btn-ghost btn-sm" onclick="WB.dtGoOAuth(' + (fromClient ? 'true' : 'false') + ')">重新登录（手机账号）</button> ' +
      '<button class="btn btn-ghost btn-sm" onclick="WB.dtGoOAuth(' + (fromClient ? 'true' : 'false') + ', true)">按企业账号登录</button> ' +
      '<button class="btn btn-ghost btn-sm" onclick="WB.copyText(\'' + home + '\')">复制网址</button>');
  }, 15000);
  dtBeacon('准备跳转');
  location.href = '/auth/dingtalk/oauth' + (lock ? '?lock=1' : '');
};
WB.startDingLogin = function () {
  const inDing = /DingTalk/i.test(navigator.userAgent);
  dtBeacon(inDing ? '在钉钉内打开' : '点击钉钉登录', navigator.userAgent.slice(0, 110));
  WB.dtGoOAuth(inDing);
};
// 钉钉把免登 code 直接挂到首页地址上时的兜底（部分「钉钉内免登」配置会这么回跳）
WB.dingSubmitCode = function (code) {
  showLogin();
  const st = $('#dt-login-status');
  if (st) { st.classList.remove('hidden'); st.innerHTML = '正在用钉钉身份登录…'; }
  dtBeacon('在钉钉内打开', '收到 authCode，提交登录');
  // 用表单 POST 提交：浏览器会自然跟随 302 并接受服务端下发的会话 Cookie，
  // 比 fetch 稳（fetch 拿不到重定向地址，跨重定向的 Set-Cookie 也不可靠）
  const f = document.createElement('form');
  f.method = 'POST'; f.action = '/auth/dingtalk/callback';
  const i = document.createElement('input'); i.type = 'hidden'; i.name = 'authCode'; i.value = code;
  f.appendChild(i); document.body.appendChild(f); f.submit();
};

async function init() {
  const qp = new URLSearchParams(location.search);
  const directCode = qp.get('authCode') || qp.get('code');
  if (directCode && !qp.get('ding')) { WB.dingSubmitCode(directCode); return; }
  if (qp.get('ding') && qp.get('ding') !== 'ok') {
    const nick = qp.get('nick') || '';
    // 钉钉拒绝给身份信息时，服务端会把「缺哪个权限点」带回来。这里照着说，
    // 并且把钉钉给的一键申请链接一并亮出来 —— 这个权限点只能在开放平台申请，用户自己点最快。
    const need = qp.get('need') || '';
    const need1 = (need.split(',')[0] || '').trim();
    const applyUrl = need1 ? 'https://open-dev.dingtalk.com/appscope/apply?content=<DINGTALK_CLIENT_ID>%23' + encodeURIComponent(need1) : '';
    const infoMsg = need
      ? '钉钉拒绝给出你的身份信息，缺权限点 ' + need + '。' +
        '这是应用侧的权限没开通，不是你这边的问题 —— 让管理员点下面的链接申请，然后发布版本再试。'
      : '获取钉钉用户信息失败。请联系管理员确认「OSS免登」已申请个人信息读权限。';
    const msg = { notconfigured: '尚未配置钉钉应用凭证（DINGTALK_CLIENT_ID / DINGTALK_CLIENT_SECRET），请先在服务端环境变量中设置', nocode: '钉钉授权未返回 code', tokenfail: '钉钉令牌交换失败（请检查应用凭证/回调域名）', infofail: infoMsg, nomatch: '钉钉账号未匹配到工作台成员' + (nick ? '（昵称：' + nick + '）' : '') + '，请联系管理员添加账号', error: '钉钉登录异常' }[qp.get('ding')] || '钉钉登录失败';
    setTimeout(() => toast(msg, 'err'), 400);
    // 报错同时落在登录页上，别让关键信息跟着 toast 一起消失
    if (qp.get('ding') === 'infofail') {
      const box = $('#dt-login-status');
      if (box) {
        box.classList.remove('hidden');
        box.innerHTML = '<b>登录没走通</b><br>' + esc(infoMsg) +
          (applyUrl ? '<br><br>一键申请这个权限：<br><a href="' + esc(applyUrl) + '" target="_blank" rel="noreferrer" style="word-break:break-all;font-size:11.5px">' + esc(applyUrl) + '</a>' : '') +
          '<br><br><span class="muted" style="font-size:11.5px">申请后还要在钉钉开放平台发布版本，企业管理员在工作台「应用管理 → 授权管理」里点一次授权。</span>';
      }
    }
  }
  if (qp.get('bind') === '1') { showLogin(); setTimeout(() => WB.dingBind(qp.get('nick') || ''), 250); return; }
  try {
    const r = await fetch('/auth/me', { credentials: 'same-origin' });
    if (r.ok) { const j = await r.json(); if (j.ok) { WB.me = j.data.user; await enterApp(); return; } }
  } catch (e) {}
  showLogin();
  dtBeacon('页面打开', location.search.slice(0, 120) || '(无参数)');
}
function showLogin() { $('#login').classList.remove('hidden'); $('#app').classList.add('hidden'); }
// 首次 OAuth 登录未匹配 → 自助绑定管理员已添加的账号
WB.dingBind = async urlNick => {
  try {
    const r = await fetch('/auth/dingtalk/roster', { credentials: 'same-origin' }); const j = await r.json(); const d = (j && j.data) || {};
    const nick = d.nick || urlNick || '';
    const list = d.candidates || [];
    if (!list.length) {
      modal('绑定钉钉账号', `<p style="font-size:13px;color:var(--ink2);line-height:1.9">钉钉登录成功${nick ? '（昵称：' + esc(nick) + '）' : ''}，但<b>没有与你的钉钉身份一致、且尚未绑定</b>的工作台账号。<br>请联系管理员：在后台「成员账号」核对/补全你的<b>钉钉姓名</b>（需与你的钉钉昵称可对应），或直接为你的账号绑定钉钉身份后重试。</p>`, '');
      return;
    }
    const rows = list.map(u => `<div class="task-row" style="cursor:pointer" onclick="WB.bindPick('${u.id}')">${avHtml(u, 36)}<div style="flex:1"><div class="tt">${esc(u.name)} ${u.role === 'admin' ? '<span class="tag t-lime">负责人</span>' : ''}</div><div class="muted" style="font-size:11.5px">${esc(u.title || '')}${u.dingtalk_name ? ' · 钉钉登记：' + esc(u.dingtalk_name) : ''}</div></div><span class="tag t-blue">绑定并登录</span></div>`).join('');
    modal('绑定钉钉账号', `<p style="font-size:13px;color:var(--ink2);margin-bottom:14px">钉钉登录成功（昵称：<b>${esc(nick || '未知')}</b>）。系统已用你的钉钉身份与花名册登记信息核验，下面<b>仅显示与你本人一致</b>的待绑定账号，请选择本人完成绑定：</p>${rows}`, '');
  } catch (e) { toast('无法加载账号列表：' + e.message, 'err'); }
};
WB.bindPick = async uid => {
  try {
    const res = await fetch('/auth/dingtalk/bind', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: uid }) });
    const j = await res.json();
    if (!j.ok) throw new Error(j.error || '绑定失败');
    closeModal(); toast('绑定成功，正在进入工作台…', 'ok');
    setTimeout(() => { location.href = '/'; }, 500);
  } catch (e) { toast(e.message, 'err'); }
};

async function enterApp() {
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
  $('#view').innerHTML = '<div class="skel" style="height:120px;margin-bottom:18px"></div><div class="skel" style="height:260px"></div>';
  try {
    WB.data = await api('/api/bootstrap'); WB.demo = false;
  } catch (e) {
    WB.data = window.MOCK; WB.demo = true; WB.me = WB.data.me;
    toast('服务端数据拉取失败，已降级为本地演示数据', 'err');
  }
  renderNav(); renderTopbar(); renderView(); wireGlobal(); WB.applyPrefs();
}

/* ---------- 导航 / 顶栏 ---------- */
const NAV = [
  { id: 'overview', name: '总览', icon: 'i-overview' }, { id: 'clients', name: '客户', icon: 'i-clients' },
  { id: 'projects', name: '项目', icon: 'i-projects' }, { id: 'calendar', name: '日历', icon: 'i-calendar' },
  { id: 'tasks', name: '任务', icon: 'i-tasks', badge: true }, { id: 'members', name: '成员', icon: 'i-members' },
  { id: 'insights', name: '数据', icon: 'i-insights' }, { id: 'mcp', name: 'MCP 接入', icon: 'i-mcp' },
  { id: 'settings', name: '设置', icon: 'i-settings' },
  { id: 'admin', name: '管理后台', icon: 'i-admin' },
];
function renderNav() {
  const allowed = WB.data.allowed_views || [];
  const openTasks = (WB.data.tasks || []).filter(t => !t.done).length;
  $('#nav').innerHTML = `<div class="nav-logo">协</div>` + NAV.filter(n => allowed.includes(n.id)).map(n =>
    `<button class="nav-i ${WB.view === n.id ? 'on' : ''}" data-nav="${n.id}" onclick="WB.go('${n.id}')"><svg class="ic"><use href="#${n.icon}"/></svg>${n.badge && openTasks ? '<span class="badge"></span>' : ''}<span class="tip">${n.name}</span></button>`
  ).join('') + `<div class="nav-sp"></div><button class="nav-i" onclick="WB.logout()"><svg class="ic"><use href="#i-settings"/></svg><span class="tip">退出登录</span></button>`;
}
function renderTopbar() {
  const names = { overview: '总览', clients: '客户', projects: '项目', calendar: '日历', tasks: '任务', members: '成员', insights: '数据', mcp: 'MCP 接入', settings: '设置', admin: '管理后台' };
  $('#tb-title').textContent = names[WB.view] || '总览';
  $('#tb-greet').textContent = (WB.data.metrics && WB.data.metrics.greeting) || '';
  $('#tb-newproj').classList.toggle('hidden', !can('project.create'));
  const online = (WB.data.members || []).filter(m => m.online).slice(0, 5);
  $('#online-stack').innerHTML = online.map(m => avHtml(m, 30)).join('');
  fixAv($('#online-stack'));
}
WB.go = v => { WB.view = v; renderNav(); renderTopbar(); renderView(); track('page_view', v); window.scrollTo(0, 0); $('#view').scrollTop = 0; };
WB.logout = async () => { try { await api('/auth/logout', { method: 'POST' }); } catch (e) {} location.reload(); };

/* ---------- 视图路由 ---------- */
function renderView() {
  const v = $('#view');
  const map = { overview: viewOverview, clients: viewClients, projects: viewProjects, calendar: viewCalendar, tasks: viewTasks, members: viewMembers, insights: viewInsights, mcp: viewMcp, settings: viewSettings, admin: viewAdmin };
  const fn = map[WB.view] || viewOverview;
  v.innerHTML = fn();
  if (WB.view === 'overview') WB.loadActivity();
  fixAv(v);
  if (WB.view === 'tasks' && WB.taskView === 'board') wireDrag();
}
WB.rerender = renderView;

/* ================= 总览 ================= */
function viewOverview() {
  const m = WB.data.metrics || {};
  const tasks = (WB.data.tasks || []).slice().sort((a, b) => (a.done - b.done) || (b.overdue - a.overdue));
  const load = (m.load || []).slice().sort((a, b) => b.load - a.load).slice(0, 5);
  const feed = buildFeed();
  return `
  <div class="grid" style="grid-template-columns:repeat(3,1fr)">
    <div class="card"><h3>完成的任务数</h3><div class="row" style="align-items:flex-end;gap:8px"><b class="num" style="font-size:30px;color:var(--lime)">${m.tasksDone}</b><span class="muted" style="font-size:12px">全部 ${m.tasksTotal || 0} 项，未完成 ${m.myOpen || 0} 项</span></div>${sparkline(m.doneSeries, '#CBF74E')}</div>
    <div class="card"><h3>逾期的任务数</h3><div class="row" style="align-items:flex-end;gap:8px"><b class="num" style="font-size:30px;color:${(m.overdueCount || 0) ? 'var(--red)' : 'var(--ink)'}">${m.overdueCount || 0}</b><span class="muted" style="font-size:12px">${(m.overdueCount || 0) ? '这些是过了截止日还没做完的' : '没有超期的活'}</span></div><div class="muted" style="font-size:11.5px;margin-top:8px">按任务的截止日期和是否完成算出来</div></div>
    <div class="card"><h3>待结算的金额</h3><div class="row" style="align-items:flex-end;gap:8px"><b class="num" style="font-size:30px;color:var(--orange)">${money(m.pendingAmount)}</b><span class="muted" style="font-size:12px">已回款 ${money(m.receivedAmount)}</span></div><div class="muted" style="font-size:11.5px;margin-top:8px">合同额减掉已收的，来自结算单</div></div>
  </div>
  <div class="card" style="margin-top:18px">
    <div class="row wrap" style="justify-content:space-between">
      <div class="row wrap" style="gap:34px">
        <div><div class="muted" style="font-size:12px">签约客户</div><b class="num" style="font-size:22px">${m.signedClients || 0}</b></div>
        <div><div class="muted" style="font-size:12px">待回款金额</div><b class="num" style="font-size:22px;color:var(--orange)">${money(m.pendingAmount)}</b></div>
        <div><div class="muted" style="font-size:12px">本月已回款</div><b class="num" style="font-size:22px;color:var(--green)">${money(m.receivedAmount)}</b></div>
        <div><div class="muted" style="font-size:12px">逾期结算</div><b class="num" style="font-size:22px;color:${(m.overdueSettle || 0) ? 'var(--red)' : 'var(--ink)'}">${m.overdueSettle || 0}</b></div>
      </div>
      <button class="btn btn-ghost btn-sm" onclick="WB.go('clients')">查看客户与回款 →</button>
    </div>
  </div>
  <div class="grid" style="grid-template-columns:1.6fr 1fr;margin-top:24px">
    <div>
      <div class="sec-title">我的任务 <span class="tag t-grey">${tasks.filter(t => !t.done).length} 待推进</span></div>
      ${tasks.slice(0, 9).map(taskRow).join('') || '<div class="card muted">暂无任务</div>'}
      <div class="sec-title">成员负载排行 Top5</div>
      <div class="card">${load.map(l => `<div style="margin-bottom:14px;cursor:pointer" onclick="WB.memberDetail('${l.id}')"><div class="row" style="justify-content:space-between;margin-bottom:6px"><span class="row" style="gap:8px">${avHtml(memberById(l.id), 24)} ${esc(l.name)} <span class="muted" style="font-size:11px">未完成 ${l.open || 0}${l.late ? ' · 超期 ' + l.late : ''}</span></span><b class="num" style="color:${l.load > 90 ? 'var(--orange)' : 'var(--ink)'}">${l.load}%</b></div><div class="bar"><i class="${l.load > 90 ? 'warn' : ''}" style="width:${l.load}%"></i></div></div>`).join('') || '<div class="muted">还没有任务数据</div>'}
      <div class="muted" style="font-size:11px;margin-top:4px">负载 50% 是团队平均水平，100% 是两倍于平均；按未完成和超期任务数算。点名字看这个人的项目和任务。</div></div>
    </div>
    <div>
      <div class="sec-title">提醒</div>
      <div class="card">${(() => {
        const p = WB.prefsOf();
        const rows = ((WB.data.metrics || {}).notifs || []).filter(n => p['notif_' + n.kind] !== false);
        return rows.length ? rows.slice(0, 6).map(n => `<div class="row" style="gap:9px;margin-bottom:11px;align-items:flex-start"><span class="tag ${n.kind === 'overdue' ? 't-orange' : n.kind === 'assign' ? 't-blue' : 't-grey'}" style="min-width:60px;justify-content:center">${n.kind === 'overdue' ? '逾期' : n.kind === 'assign' ? '指派' : '站会'}</span><a href="javascript:void(0)" onclick="WB.taskDetail('${n.id}')" style="flex:1;font-size:12.5px;text-decoration:none;color:var(--ink)">${esc(n.text)}</a></div>`).join('') : '<div class="muted" style="font-size:12.5px">按你勾的开关，现在没有需要提醒的</div>';
      })()}</div>
      <div class="sec-title">操作动态</div>
      <div class="card" id="activity-box"><div class="muted">加载中…</div></div>
      <div class="sec-title">8 月 · 迷你月历</div>
      ${miniCal()}
    </div>
  </div>`;
}
// 操作动态：负责人看全团队的聚合（谁、通过什么方式、几次），点开是清单；
// 普通成员只看自己的清单。数据来源是版本表，页面和 MCP 的每一次写入都在里面。
WB.loadActivity = async () => {
  const box = $('#activity-box'); if (!box) return;
  try {
    const r = await api('/api/activity');
    if (r.mode === 'admin') {
      box.innerHTML = (r.groups || []).map(g => {
        const who = memberById(g.actor_id) || { name: g.actor_id || '未知' };
        return `<div class="row" style="gap:11px;margin-bottom:14px;align-items:flex-start;cursor:pointer" onclick="WB.activityList('${g.actor_id}','${g.source || 'ui'}')">${avHtml(who, 30)}<div style="flex:1"><div style="font-size:13px"><b>${esc(who.name)}</b> <span class="muted">通过 ${WB.viaLabel(g.source)} 执行了</span> <b>${g.count}</b> <span class="muted">次操作</span></div><div class="muted" style="font-size:11.5px;margin-top:2px">点开看具体做了什么</div></div></div>`;
      }).join('') || '<div class="muted">还没有操作记录</div>';
    } else {
      box.innerHTML = (r.items || []).map(it => WB.activityRow(it)).join('') || '<div class="muted">你还没有操作记录</div>';
    }
    fixAv(box);
  } catch (e) { box.innerHTML = '<div class="muted">操作记录读取失败</div>'; }
};
WB.viaLabel = s => s === 'mcp' ? 'MCP' : s === 'approval' ? '审批' : '页面';
WB.actLabel = it => ({ create: '新增了', update: '改了', delete: '删了', batch_create: '批量新增了', rollback: '撤销了', move: '挪动了', toggle: '切换了', import: '导入了' }[it.action] || it.action)
  + ' ' + ({ wb_clients: '客户', wb_settlements: '结算', wb_projects: '项目', wb_tasks: '任务', wb_events: '日程', wb_task_comments: '评论', wb_milestones: '里程碑', wb_docs: '项目文档', wb_task_files: '任务附件', wb_subtasks: '子任务', wb_users: '账号' }[it.table] || it.table)
  + ' ' + (it.entity_id || '');
WB.activityRow = it => `<div class="row" style="gap:9px;margin-bottom:11px;cursor:pointer" onclick="WB.activityDetail('${it.id}')"><span class="tag t-grey" style="min-width:52px;justify-content:center">${WB.viaLabel(it.source)}</span><div style="flex:1"><div style="font-size:12.5px">${esc(WB.actLabel(it))}</div><div class="muted" style="font-size:11px">${esc(String(it.at || '').slice(0, 16).replace('T', ' '))}</div></div><span class="muted" style="font-size:11px">看详情 →</span></div>`;
WB.activityList = async (actorId, source) => {
  const rows = await api('/api/activity/items/' + encodeURIComponent(actorId) + '/' + encodeURIComponent(source || 'ui'));
  modal('操作清单', (rows || []).map(it => WB.activityRow(it)).join('') || '<div class="muted">没有记录</div>', '<button class="btn btn-primary" style="width:auto" onclick="WB.closeModal()">关闭</button>');
};
WB.actDiff = (b, a) => {
  const keys = Object.keys(Object.assign({}, b || {}, a || {}));
  if (!keys.length) return '<div class="muted">这次操作没有留下改动前后的数据</div>';
  return `<table class="tbl"><thead><tr><th>字段</th><th>改动前</th><th>改动后</th></tr></thead><tbody>${keys.map(k => {
    const bv = b ? b[k] : undefined, av = a ? a[k] : undefined;
    const ch = JSON.stringify(bv) !== JSON.stringify(av);
    return `<tr style="${ch ? 'background:rgba(203,247,78,.06)' : ''}"><td class="muted">${esc(k)}</td><td style="color:var(--ink3)">${esc(JSON.stringify(bv === undefined ? null : bv))}</td><td style="color:${ch ? 'var(--green)' : 'var(--ink3)'}">${esc(JSON.stringify(av === undefined ? null : av))}</td></tr>`;
  }).join('')}</tbody></table>`;
};
WB.activityDetail = async id => {
  const v = await api('/api/versions/' + id); if (!v) return toast('找不到这条记录', 'err');
  let b = null, a = null;
  try { b = v.before_data ? JSON.parse(v.before_data) : null; } catch (e) {}
  try { a = v.after_data ? JSON.parse(v.after_data) : null; } catch (e) {}
  modal('这次操作做了什么', `
    <div class="row wrap" style="gap:8px;margin-bottom:14px"><span class="tag t-blue">通过 ${WB.viaLabel(v.source)}</span><span class="tag t-grey">${esc(WB.actLabel({ action: v.action, table: v.entity_table, entity_id: v.entity_id }))}</span><span class="muted" style="font-size:11.5px">${esc(String(v.created_at || '').slice(0, 16).replace('T', ' '))}</span></div>
    ${WB.actDiff(b, a)}
    ${v.evolution ? '<div class="muted" style="font-size:12px;margin-top:12px">当时的说明：' + esc(v.evolution) + '</div>' : ''}`,
    `<button class="btn btn-ghost" onclick="WB.closeModal()">关闭</button><button class="btn btn-danger" onclick="WB.rollbackVersion('${v.id}')">撤销这次操作</button>`);
};
WB.rollbackVersion = async id => {
  if (!confirm('撤销后，这次改动会还原成改动之前的样子。继续？')) return;
  try {
    await api('/api/versions/' + id + '/rollback', { method: 'POST' });
    toast('已撤销'); WB.closeModal();
    if (WB.refreshThen) WB.refreshThen(() => { WB.loadActivity(); });
  } catch (e) { toast(e.message, 'err'); }
};

// 今日动态流直接取服务端给的操作流水，不再自己拼假条目（以前连时间都是 Math.random 现编的）
function buildFeed() {
  return (WB.data.metrics && WB.data.metrics.feed) || [];
}
// 动态流里点了能跳：任务进任务详情，项目进项目详情，客户进客户页
WB.jumpTo = (kind, id) => {
  if (kind === 'task') return WB.taskDetail(id);
  if (kind === 'project') return WB.projectDetail(id);
  if (kind === 'client') return WB.go('clients');
};
function taskRow(t) {
  const owner = memberById(t.owner_id);
  return `<div class="task-row ${t.done ? 'done' : ''} ${t.overdue && !t.done ? 'overdue' : ''}">
    <div class="cbx ${t.done ? 'on' : ''}" onclick="WB.toggleTask('${t.id}',${!t.done})">${t.done ? '<svg class="ic" style="width:13px;height:13px"><use href="#i-check"/></svg>' : ''}</div>
    <div style="flex:1;min-width:0"><div class="tt" style="cursor:pointer" onclick="WB.taskDetail('${t.id}')">${esc(t.title)}</div>
      <div class="row muted" style="gap:8px;font-size:11.5px;margin-top:3px"><span class="pill ${t.prio}">${t.prio}</span>${t.project ? esc(projectById(t.project).name || '') : '个人任务'} · 截止 ${esc(t.due || '')}${t.sub ? ' · 子任务 ' + esc(t.sub) : ''}</div></div>
    ${t.overdue && !t.done ? '<span class="tag t-orange">逾期</span>' : ''}
    ${avHtml(owner, 28)}</div>`;
}
function miniCal() {
  const cells = calCells();
  const dayEvents = (WB.data.events || []).filter(e => e.day === WB.selDay);
  return `<div class="card">
    <div class="row" style="justify-content:space-between;margin-bottom:10px"><b>2026 年 8 月</b><span class="muted" style="font-size:12px">今天 ${TODAY} 号</span></div>
    <div class="cal">${cells}</div>
    <div style="margin-top:14px;border-top:1px solid var(--line);padding-top:12px">
      <div class="row" style="justify-content:space-between"><b style="font-size:13px">${YEAR}年${MONTH}月${WB.selDay}日 日程</b>${can('event.create') ? `<button class="btn btn-ghost btn-sm" onclick="WB.newEvent(${WB.selDay})">+ 新建</button>` : ''}</div>
      ${dayEvents.length ? dayEvents.map(e => `<div class="row" style="gap:9px;margin-top:9px;font-size:12.5px"><span style="width:4px;height:26px;border-radius:3px;background:var(--${e.color === 'grey' ? 'ink3' : e.color})"></span><div style="flex:1"><b>${esc(e.time)} ${esc(e.title)}</b><div class="muted" style="font-size:11px">${esc(e.meta || '')}</div></div>${can('event.delete') ? `<button class="x" onclick="WB.delEvent('${e.id}')">✕</button>` : ''}</div>`).join('') : '<div class="muted" style="margin-top:9px;font-size:12.5px">当天暂无日程</div>'}
    </div></div>`;
}
function calCells() {
  const first = new Date(YEAR, MONTH - 1, 1).getDay();
  const lead7 = (first + 6) % 7; // 周一开头，0~6
  const days = new Date(YEAR, MONTH, 0).getDate();
  // 「周末隐藏」是真的把周六周日排掉，不是灰掉：表头缩到五列，网格跟着切五列
  const hideW = !!(WB.prefsOf && WB.prefsOf().hideWeekend);
  const names = hideW ? ['一', '二', '三', '四', '五'] : ['一', '二', '三', '四', '五', '六', '日'];
  const dows = names.map(d => `<div class="dow">${d}</div>`).join('');
  // 首日落在周末时它本身就不显示，空格不该按 5/6 补，直接顶到下一行开头
  const lead = hideW ? (lead7 < 5 ? lead7 : 0) : lead7;
  let out = dows;
  for (let i = 0; i < lead; i++) out += '<div class="cell empty"></div>';
  const ms = {}; (WB.data.milestones || []).forEach(x => { ms[x.day] = x; });
  for (let d = 1; d <= days; d++) {
    const wd = (lead7 + d - 1) % 7;
    if (hideW && wd >= 5) continue;
    const evs = (WB.data.events || []).filter(e => e.day === d);
    const dots = evs.slice(0, 3).map(e => `<i style="background:var(--${e.color === 'grey' ? 'ink3' : e.color})"></i>`).join('');
    out += `<div class="cell ${d === TODAY ? 'today' : ''} ${d === WB.selDay ? 'sel' : ''}" onclick="WB.pickDay(${d})"><span class="dn num">${d}</span>${ms[d] ? '<span class="msring"></span>' : ''}<span class="dots">${dots}</span></div>`;
  }
  return out;
}
WB.pickDay = d => { WB.selDay = d; if (WB.view === 'overview') renderView(); else { WB.calDay = d; renderView(); } };

/* ================= 客户 ================= */
function viewClients() {
  const f = WB.filters;
  let list = (WB.data.clients || []).slice();
  if (f.status) list = list.filter(c => c.status === f.status);
  if (f.level) list = list.filter(c => c.level === f.level);
  if (f.owner) list = list.filter(c => c.owner_id === f.owner);
  if (f.q) list = list.filter(c => (c.name + c.contact + c.industry).toLowerCase().includes(f.q.toLowerCase()));
  const stats = c => {
    const ss = (WB.data.settlements || []).filter(s => s.client_id === c.id);
    const amount = ss.reduce((a, s) => a + Number(s.amount || 0), 0);
    const rec = ss.reduce((a, s) => a + Number(s.received || 0), 0);
    const pcount = (WB.data.projects || []).filter(p => p.client_id === c.id).length;
    return { amount, rec, pending: amount - rec, pcount };
  };
  const cards = list.map(c => {
    const s = stats(c); const o = memberById(c.owner_id);
    return `<div class="card" style="cursor:pointer" onclick="WB.clientDetail('${c.id}')">
      <div class="row" style="justify-content:space-between"><b style="font-size:15px">${esc(c.name)}</b>${statusTag(c.status)}</div>
      <div class="muted" style="font-size:12.5px;margin:6px 0 14px">${esc(c.contact || '')} · ${esc(c.industry || '')}</div>
      <div class="row wrap" style="gap:8px;margin-bottom:14px"><span class="tag t-lime">等级 ${c.level}</span><span class="tag t-grey">${s.pcount} 个项目</span></div>
      <div class="row" style="justify-content:space-between;font-size:12.5px"><span class="muted">合同 ${money(s.amount)}</span><span style="color:var(--green)">已回 ${money(s.rec)}</span><span style="color:var(--orange)">待回 ${money(s.pending)}</span></div>
      <div class="row" style="gap:8px;margin-top:14px;padding-top:12px;border-top:1px solid var(--line)">${avHtml(o, 26)}<span class="muted" style="font-size:12px">负责人 ${esc(o.name)}</span></div></div>`;
  }).join('');
  const rows = list.map(c => {
    const s = stats(c); const o = memberById(c.owner_id);
    return `<tr onclick="WB.clientDetail('${c.id}')" style="cursor:pointer"><td><b>${esc(c.name)}</b></td><td>${esc(c.contact || '')}</td><td><span class="tag t-lime">${c.level}</span></td><td>${statusTag(c.status)}</td><td>${esc(o.name)}</td><td class="num">${s.pcount}</td><td class="num">${money(s.amount)}</td><td class="num" style="color:var(--green)">${money(s.rec)}</td><td class="num" style="color:var(--orange)">${money(s.pending)}</td></tr>`;
  }).join('');
  const opts = (arr, cur, ph) => `<option value="">${ph}</option>` + arr.map(v => `<option value="${v}" ${cur === v ? 'selected' : ''}>${v}</option>`).join('');
  return `
  <div class="row wrap" style="gap:10px;margin-bottom:18px">
    <input style="max-width:220px" placeholder="搜索客户名/联系人/行业" value="${esc(f.q)}" oninput="WB.filters.q=this.value;WB.softRender()">
    <select style="max-width:130px" onchange="WB.filters.status=this.value;WB.softRender()">${opts(['潜在', '签约', '暂停', '流失'], f.status, '全部状态')}</select>
    <select style="max-width:110px" onchange="WB.filters.level=this.value;WB.softRender()">${opts(['A', 'B', 'C'], f.level, '全部等级')}</select>
    <select style="max-width:150px" onchange="WB.filters.owner=this.value;WB.softRender()"><option value="">全部负责人</option>${(WB.data.members || []).map(m => `<option value="${m.id}" ${f.owner === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
    <div class="spacer"></div>
    <div class="seg"><button class="${WB.clientView === 'card' ? 'on' : ''}" onclick="WB.clientView='card';WB.rerender()">卡片</button><button class="${WB.clientView === 'table' ? 'on' : ''}" onclick="WB.clientView='table';WB.rerender()">表格</button></div>
    <button class="btn btn-primary btn-sm" onclick="WB.clientForm()"><svg class="ic" style="width:15px;height:15px"><use href="#i-plus"/></svg> 新建客户</button>
  </div>
  ${WB.clientView === 'card' ? `<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(280px,1fr))">${cards || '<div class="card muted">无匹配客户</div>'}</div>`
    : `<div class="card" style="padding:6px"><table class="tbl"><thead><tr><th>客户</th><th>联系人</th><th>等级</th><th>状态</th><th>负责人</th><th>项目</th><th>合同金额</th><th>已回款</th><th>待回款</th></tr></thead><tbody>${rows}</tbody></table></div>`}`;
}
WB.softRender = () => { const v = $('#view'); v.innerHTML = viewClients(); fixAv(v); const inp = $('input[placeholder^="搜索客户"]', v); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } };

WB.clientDetail = id => {
  const c = clientById(id); if (!c.id) return;
  const ss = (WB.data.settlements || []).filter(s => s.client_id === id);
  const ps = (WB.data.projects || []).filter(p => p.client_id === id);
  const amount = ss.reduce((a, s) => a + Number(s.amount || 0), 0), rec = ss.reduce((a, s) => a + Number(s.received || 0), 0);
  const body = `<div class="grid" style="grid-template-columns:1fr 1fr;gap:20px">
    <div>
      <div class="mini-h">客户资料</div>
      ${[['联系人', c.contact], ['电话', c.phone], ['邮箱', c.email], ['行业', c.industry], ['等级', c.level], ['状态', c.status], ['负责人', memberById(c.owner_id).name], ['地址', c.address], ['备注', c.note]].map(([k, v]) => `<div class="row" style="justify-content:space-between;padding:7px 0;border-bottom:1px solid rgba(42,42,50,.5);font-size:13px"><span class="muted">${k}</span><b>${esc(v || '—')}</b></div>`).join('')}
      <div class="mini-h" style="margin-top:20px">关联项目 (${ps.length})</div>
      ${ps.map(p => `<div class="row" style="justify-content:space-between;padding:9px 0;font-size:13px"><span>${esc(p.name)} <span class="tag t-grey">${p.code}</span></span><span class="muted">${money(p.contract_amount)}</span></div>`).join('') || '<div class="muted">暂无项目</div>'}
      <button class="btn btn-ghost btn-sm" style="margin-top:12px" onclick="WB.projectForm(null,'${id}')">+ 在此客户下新建项目</button>
    </div>
    <div>
      <div class="row" style="justify-content:space-between"><div class="mini-h">结算管理</div></div>
      <div class="row wrap" style="gap:20px;margin-bottom:14px">
        <div><div class="muted" style="font-size:11.5px">合同金额</div><b class="num">${money(amount)}</b></div>
        <div><div class="muted" style="font-size:11.5px">已回款</div><b class="num" style="color:var(--green)">${money(rec)}</b></div>
        <div><div class="muted" style="font-size:11.5px">待回款</div><b class="num" style="color:var(--orange)">${money(amount - rec)}</b></div>
      </div>
      ${ss.map(s => `<div class="card" style="padding:14px;margin-bottom:10px;background:var(--card2)">
        <div class="row" style="justify-content:space-between"><b class="num" style="font-size:14px">${money(s.amount)}</b>${statusTag(s.status)}</div>
        <div class="muted" style="font-size:12px;margin-top:6px">账期 ${esc(s.due_date || '—')} · 已回 ${money(s.received)}${s.invoice_no ? ' · ' + esc(s.invoice_no) : ''}</div>
        <div class="muted" style="font-size:12px;margin-top:2px">${esc(s.note || '')}</div>
        <div class="row" style="gap:8px;margin-top:10px"><button class="btn btn-ghost btn-sm" onclick="WB.settleForm('${s.id}','${id}')">编辑</button>${can('settlement.delete') ? `<button class="btn btn-danger btn-sm" onclick="WB.delSettle('${s.id}')">删除</button>` : ''}</div>
      </div>`).join('') || '<div class="muted">暂无结算记录</div>'}
      <button class="btn btn-primary btn-sm" style="margin-top:6px" onclick="WB.settleForm(null,'${id}')">+ 新增结算</button>
    </div></div>
  <div class="row" style="gap:10px;margin-top:20px;padding-top:16px;border-top:1px solid var(--line)">
    <button class="btn btn-ghost btn-sm" onclick="WB.clientForm('${id}')">编辑客户</button>
    ${can('client.delete') ? `<button class="btn btn-danger btn-sm" onclick="WB.delClient('${id}')">删除客户</button>` : '<span class="muted" style="font-size:12px">删除客户需「删除客户」权限</span>'}
  </div>`;
  modal(c.name, body, '', true);
};

WB.clientForm = id => {
  const c = id ? clientById(id) : {};
  const memOpts = (WB.data.members || []).map(m => `<option value="${m.id}" ${c.owner_id === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
  const body = `<div class="grid" style="grid-template-columns:1fr 1fr;gap:14px">
    ${fld('名称', 'name', c.name)}${fld('联系人', 'contact', c.contact)}
    ${fld('电话', 'phone', c.phone)}${fld('邮箱', 'email', c.email)}
    ${fld('行业', 'industry', c.industry)}${selFld('等级', 'level', ['A', 'B', 'C'], c.level || 'B')}
    ${selFld('状态', 'status', ['潜在', '签约', '暂停', '流失'], c.status || '潜在')}
    <div class="field"><label>负责人</label><select id="cf-owner_id">${memOpts}</select></div>
    <div class="field" style="grid-column:1/3"><label>地址</label><input id="cf-address" value="${esc(c.address || '')}"></div>
    <div class="field" style="grid-column:1/3"><label>备注</label><textarea id="cf-note" rows="2">${esc(c.note || '')}</textarea></div></div>`;
  modal(id ? '编辑客户' : '新建客户', body, `<button class="btn btn-ghost" onclick="WB.closeModal()">取消</button><button class="btn btn-primary" style="width:auto" onclick="WB.saveClient('${id || ''}')">保存</button>`);
};
const fld = (label, key, val) => `<div class="field"><label>${label}</label><input id="cf-${key}" value="${esc(val || '')}"></div>`;
const selFld = (label, key, arr, cur) => `<div class="field"><label>${label}</label><select id="cf-${key}">${arr.map(v => `<option ${cur === v ? 'selected' : ''}>${v}</option>`).join('')}</select></div>`;
function readForm(keys) { const o = {}; keys.forEach(k => { const el = $('#cf-' + k); if (el) o[k] = el.value; }); return o; }
WB.saveClient = async id => {
  const body = readForm(['name', 'contact', 'phone', 'email', 'industry', 'level', 'status', 'owner_id', 'address', 'note']);
  if (!body.name) return toast('客户名称必填', 'err');
  try {
    if (id) { await api('/api/clients/' + id, { method: 'PUT', body }); track('编辑客户', body.name); }
    else { await api('/api/clients', { method: 'POST', body }); track('新建客户', body.name); }
    closeModal(); toast('已保存', 'ok'); await refresh();
  } catch (e) { toast(e.message, 'err'); }
};
WB.delClient = async id => {
  if (!can('client.delete')) return toast(NEED_LEAD, 'err');
  if (!confirm('确认删除该客户？此操作会记入审计。')) return;
  try { await api('/api/clients/' + id, { method: 'DELETE' }); track('删除客户', id); closeModal(); toast('已删除', 'ok'); await refresh(); }
  catch (e) { toast(e.status === 403 ? NEED_LEAD : e.message, 'err'); }
};
WB.settleForm = (id, clientId) => {
  const s = id ? (WB.data.settlements || []).find(x => x.id === id) || {} : {};
  const projOpts = (WB.data.projects || []).filter(p => p.client_id === clientId).map(p => `<option value="${p.id}" ${s.project_id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  const body = `<div class="grid" style="grid-template-columns:1fr 1fr;gap:14px">
    ${fld('合同金额', 'amount', s.amount)}${fld('已回款', 'received', s.received)}
    ${selFld('结算状态', 'status', ['未开始', '待回款', '部分回款', '已结清', '逾期'], s.status || '待回款')}
    ${fld('账期(到期日)', 'due_date', s.due_date)}
    ${fld('回款日期', 'paid_at', s.paid_at)}${fld('发票号', 'invoice_no', s.invoice_no)}
    <div class="field" style="grid-column:1/3"><label>关联项目</label><select id="cf-project_id"><option value="">未关联</option>${projOpts}</select></div>
    <div class="field" style="grid-column:1/3"><label>备注</label><textarea id="cf-note" rows="2">${esc(s.note || '')}</textarea></div></div>`;
  modal(id ? '编辑结算' : '新增结算', body, `<button class="btn btn-ghost" onclick="WB.closeModal()">取消</button><button class="btn btn-primary" style="width:auto" onclick="WB.saveSettle('${id || ''}','${clientId}')">保存</button>`);
};
WB.saveSettle = async (id, clientId) => {
  const body = readForm(['amount', 'received', 'status', 'due_date', 'paid_at', 'invoice_no', 'project_id', 'note']);
  body.client_id = clientId; body.amount = Number(body.amount || 0); body.received = Number(body.received || 0);
  try {
    if (id) { await api('/api/settlements/' + id, { method: 'PUT', body }); track('编辑结算', id); }
    else { await api('/api/settlements', { method: 'POST', body }); track('新建结算', body.invoice_no); }
    closeModal(); toast('已保存', 'ok'); await refresh(); WB.clientDetail(clientId);
  } catch (e) { toast(e.message, 'err'); }
};
WB.delSettle = async id => {
  if (!can('settlement.delete')) return toast(NEED_LEAD, 'err');
  if (!confirm('确认删除该结算记录？')) return;
  try { await api('/api/settlements/' + id, { method: 'DELETE' }); track('删除结算', id); closeModal(); toast('已删除', 'ok'); await refresh(); }
  catch (e) { toast(e.status === 403 ? NEED_LEAD : e.message, 'err'); }
};

/* ================= 项目 ================= */
function viewProjects() {
  const ps = WB.data.projects || [];
  const cards = ps.map(p => {
    const c = clientById(p.client_id);
    const avs = (p.members || []).slice(0, 3).map(id => avHtml(memberById(id), 26)).join('');
    const sp = projStat(p);
    return `<div class="card ${p.highlight ? '' : ''}" style="cursor:pointer;${p.highlight ? 'border-color:rgba(203,247,78,.35)' : ''}" onclick="WB.projectDetail('${p.id}')">
      <div class="row" style="justify-content:space-between"><span class="tag t-blue">${p.code}</span>${p.highlight ? '<span class="tag t-lime">重点</span>' : statusTag(p.billing_status)}</div>
      <h3 style="font-size:16px;margin:12px 0 4px">${esc(p.name)}</h3>
      <div class="muted" style="font-size:12.5px">客户：${esc(c.name || '未归属')} · 截止 ${esc(p.deadline)}</div>
      <div style="margin:14px 0"><div class="row" style="justify-content:space-between;font-size:12px;margin-bottom:6px"><span class="muted">进度</span><b class="num">${sp.progress}%</b></div><div class="bar"><i style="width:${sp.progress}%"></i></div></div>
      <div class="row" style="justify-content:space-between;align-items:center">
        <div class="row" style="gap:6px">${avs}${p.extra ? `<span class="tag t-grey">+${p.extra}</span>` : ''}</div>
        <div class="muted num" style="font-size:11.5px">${sp.done}/${sp.total} 完成 · <span style="color:${sp.overdue ? 'var(--orange)' : 'inherit'}">${sp.overdue} 逾期</span> · 剩 ${p.days_left} 天</div>
      </div></div>`;
  }).join('');
  return `<div class="row" style="justify-content:space-between;margin-bottom:18px"><div class="muted">${ps.length} 个项目，全部归属客户</div>${can('project.create') ? '<button class="btn btn-primary btn-sm" onclick="WB.projectForm()">+ 新建项目</button>' : ''}</div>
  <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr))">
    ${cards}
    <div class="card" style="border-style:dashed;display:grid;place-items:center;min-height:180px;cursor:pointer;color:var(--ink3)" onclick="${can('project.create') ? 'WB.projectForm()' : `WB.needLead()`}"><div style="text-align:center"><div style="font-size:26px">+</div><div>新建项目<br><span style="font-size:12px">需选择归属客户</span></div></div></div>
  </div>`;
}
WB.needLead = () => toast(NEED_LEAD, 'err');

// 项目进度以前是手填的一个数字，任务做完它也不动。只要项目下挂着任务，就直接按任务算：
// 进度 = 已完成 / 总数，完成数和逾期数也一起算。没挂任务的项目才用填的进度。
function projStat(p) {
  const ts = (WB.data.tasks || []).filter(t => t.project === p.id);
  if (!ts.length) return { progress: Number(p.progress || 0), total: Number(p.total || 0), done: Number(p.done || 0), overdue: Number(p.overdue || 0) };
  const done = ts.filter(t => t.done).length;
  return { progress: Math.round(done / ts.length * 100), total: ts.length, done, overdue: ts.filter(t => !t.done && t.overdue).length };
}

WB.projectDetail = id => {
  const p = projectById(id); if (!p.id) return; WB.curProj = id; WB.view = 'projects';
  const c = clientById(p.client_id);
  const tasks = (WB.data.tasks || []).filter(t => t.project === id);
  const ss = (WB.data.settlements || []).filter(s => s.client_id === p.client_id);
  const docs = [];
  // 文件区：这个项目下所有任务挂的钉钉知识库链接，点开直接跳过去
  const tIds = {}; tasks.forEach(t => { tIds[t.id] = t.title; });
  const projFiles = (WB.data.taskFiles || []).filter(f => tIds[f.task_id]).map(f => ({ title: f.title, url: f.url, taskTitle: tIds[f.task_id] || '' }));
  const byOwner = {};
  tasks.forEach(t => { (byOwner[t.owner_id] = byOwner[t.owner_id] || []).push(t); });
  const ownerHtml = Object.keys(byOwner).map(oid => `<div style="margin-bottom:14px"><div class="row" style="gap:8px;margin-bottom:8px">${avHtml(memberById(oid), 24)}<b style="font-size:13px">${esc(memberById(oid).name)}</b><span class="tag t-grey">${byOwner[oid].length}</span></div>${byOwner[oid].map(taskRow).join('')}</div>`).join('') || '<div class="muted">暂无任务</div>';
  $('#view').innerHTML = `
    <button class="btn btn-ghost btn-sm" onclick="WB.go('projects')" style="margin-bottom:16px">← 返回项目</button>
    <div class="row wrap" style="justify-content:space-between;margin-bottom:6px">
      <div><h2 style="font-size:22px">${esc(p.name)} <span class="tag t-blue">${p.code}</span></h2><div class="muted">客户：${esc(c.name || '')} · 截止 ${esc(p.deadline)} · 进度 ${projStat(p).progress}%</div></div>
      <div class="row wrap" style="gap:22px">
        <div><div class="muted" style="font-size:11.5px">合同金额</div><b class="num">${money(p.contract_amount)}</b></div>
        <div><div class="muted" style="font-size:11.5px">结算状态</div>${statusTag(p.billing_status)}</div>
        <div><div class="muted" style="font-size:11.5px">已回/待回</div><b class="num">${money(ss.reduce((a, s) => a + Number(s.received || 0), 0))} / ${money(ss.reduce((a, s) => a + (Number(s.amount || 0) - Number(s.received || 0)), 0))}</b></div>
      </div>
    </div>
    <div class="grid" style="grid-template-columns:1fr 1fr;margin-top:20px">
      <div class="card"><div class="mini-h">任务清单（按负责人）</div>${ownerHtml}</div>
      <div class="card"><div class="mini-h">任务排期</div>${gantt(tasks)}</div>
    </div>
    <div class="sec-title">文件区 <span class="tag t-grey">${projFiles.length} 个链接</span></div>
    <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(220px,1fr))">${projFiles.map(f => `<a class="card" style="padding:16px;cursor:pointer;text-decoration:none;color:inherit" href="${esc(f.url)}" target="_blank" rel="noopener"><div class="row" style="gap:10px"><span class="tag t-blue">知识库</span><div style="flex:1;min-width:0"><div style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f.title)}</div><div class="muted" style="font-size:11.5px">${esc(f.taskTitle || '')}</div></div></div></a>`).join('') || '<div class="card muted">还没有挂接文件。文件存在钉钉知识库，在任务详情里挂链接。</div>'}</div>
    <div class="sec-title">看板</div>${kanban(tasks)}
    <div class="row" style="justify-content:space-between;margin-bottom:12px"><div class="mini-h" style="margin:0">项目文档（钉钉在线文档）</div><button class="btn btn-ghost btn-sm" style="width:auto" onclick="WB.addDoc('${id}')">+ 挂接文档</button></div>
    <div id="proj-docs"><div class="muted">加载中…</div></div>
    <p class="muted" style="font-size:11.5px;margin-top:10px">正文在钉钉在线文档里维护，这里只记标题、类型和链接。点标题直接跳过去。</p></div>
      <div class="card" style="margin-top:16px"><div class="row" style="justify-content:space-between;margin-bottom:12px"><div class="mini-h" style="margin:0">项目里程碑</div><button class="btn btn-ghost btn-sm" onclick="WB.addMilestone('${id}')">+ 新建</button></div><div id="proj-ms"><div class="muted">加载中…</div></div></div>`;
  WB.loadMilestones(id); WB.loadDocs(id);
  fixAv($('#view')); wireDrag(); wireGantt();
};
// 甘特图以前是写死的「8月17–30日」窗口，任务按「几号」摆位，月份直接被丢了 ——
// 「10月15日」会被当成 15 号塞进 8 月。现在按真实日期排窗口，窗口自己跟着任务走。
const dnum = s => { const v = String(s || ''); const t = Date.parse(v.length === 10 ? v + 'T00:00:00Z' : v); return isNaN(t) ? 0 : Math.floor(t / 86400000); };
const dstr = n => { const d = new Date(n * 86400000); return ymStr(d.getUTCFullYear(), d.getUTCMonth() + 1) + '-' + String(d.getUTCDate()).padStart(2, '0'); };
const dLabel = s => String(Number(s.slice(5, 7))) + '/' + String(Number(s.slice(8, 10)));
const dCn = s => String(Number(s.slice(5, 7))) + '月' + String(Number(s.slice(8, 10))) + '日';
function ganttWindow(tasks) {
  const today = dnum(anchorYm + '-' + String(TODAY).padStart(2, '0'));
  const starts = [], ends = [];
  (tasks || []).forEach(t => {
    const e = taskDate(t); if (e) ends.push(dnum(e));
    if (t.start_date) starts.push(dnum(t.start_date));
    else if (e) starts.push(dnum(e) - 2);
  });
  let lo, hi;
  if (!starts.length && !ends.length) { lo = today - 2; hi = today + 11; }
  else {
    // 窗口就是这批任务的实际起止。今天在区间里就顺带纳进来，不在就别硬塞，
    // 不然任务排在几个月后时窗口会被「今天」拽住，够不到真正要干的活。
    lo = Math.min.apply(null, starts); hi = Math.max.apply(null, ends);
    if (today >= lo && today <= hi) { lo = Math.min(lo, today - 2); hi = Math.max(hi, today + 2); }
  }
  return { start: lo + (WB.ganttOff || 0), span: Math.max(14, Math.min(120, hi - lo + 1)) };
}
function taskSpan(t, win) {
  const ed0 = taskDate(t) ? dnum(taskDate(t)) : win.start + win.span - 1;
  const sd0 = t.start_date ? dnum(t.start_date) : Math.max(win.start, ed0 - 2);
  const lo = win.start, hi = win.start + win.span - 1;
  const cl = v => Math.min(Math.max(v, lo), hi);
  let a = cl(sd0), b = cl(ed0); if (a > b) { const tmp = a; a = b; b = tmp; }
  return { sd: a, ed: b };
}
function gantt(tasks) {
  const rows = tasks.slice(0, 8);
  const win = ganttWindow(tasks);
  const days = Array.from({ length: win.span }, (_, i) => dstr(win.start + i));
  const today = anchorYm + '-' + String(TODAY).padStart(2, '0');
  const step = Math.max(1, Math.ceil(win.span / 22));
  const header = `<div class="gantt-row"><div style="width:130px"></div><div class="gantt-track" style="background:transparent;display:flex;height:16px;overflow:visible">${days.map((d, i) => i % step === 0 ? `<div style="flex:1;text-align:center;font-size:9px;color:${d === today ? 'var(--lime)' : 'var(--ink3)'};white-space:nowrap">${dLabel(d)}</div>` : '<div style="flex:1"></div>').join('')}</div></div>`;
  const body = rows.map(t => {
    const s = taskSpan(t, win);
    const left = ((s.sd - win.start) / win.span) * 100;
    const width = ((s.ed - s.sd + 1) / win.span) * 100;
    const cls = t.done ? 'done' : (t.prio === 'P0' && t.overdue ? 'p0' : '');
    return `<div class="gantt-row"><div style="width:130px;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.title)}</div><div class="gantt-track" data-gantt="${t.id}" data-day0="${win.start}" data-span="${win.span}"><div class="gantt-bar ${cls}" data-gid="${t.id}" data-handle="move" draggable="true" style="left:${left}%;width:${width}%"><span class="ghandle left" data-gid="${t.id}" data-handle="start" draggable="true" title="拖动调整开始日"></span><span class="glabel">${t.prio} · ${dLabel(dstr(s.sd))}–${dLabel(dstr(s.ed))}</span><span class="ghandle right" data-gid="${t.id}" data-handle="end" draggable="true" title="拖动调整结束日"></span></div></div></div>`;
  }).join('');
  return header + (body || '<div class="muted">暂无任务</div>') + `<div class="row wrap" style="gap:8px;align-items:center;margin-top:10px">
    <button class="btn btn-ghost btn-sm" onclick="WB.ganttShift(-7)">◀ 前移一周</button>
    <button class="btn btn-ghost btn-sm" onclick="WB.ganttShift(7)">后移一周 ▶</button>
    <button class="btn btn-ghost btn-sm" onclick="WB.ganttReset()">回到任务日期</button>
    <span class="muted" style="font-size:11px">窗口 ${dCn(days[0])}–${dCn(days[days.length - 1])} · 拖动色条两端手柄调整起止，拖动条身整体平移，松手即写库</span></div>`;
}

// 甘特窗口可以按需要前后挪：默认自动跟着任务的日期走，不够看就往前/往后翻一周。
WB.ganttShift = n => { WB.ganttOff = (WB.ganttOff || 0) + n; WB.projectDetail(WB.curProj); };
WB.ganttReset = () => { WB.ganttOff = 0; WB.projectDetail(WB.curProj); };
function wireGantt() {
  const bind = (el, id, handle) => {
    el.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', JSON.stringify({ id, handle })); e.stopPropagation(); el.classList.add('drag'); });
    el.addEventListener('dragend', () => el.classList.remove('drag'));
  };
  $$('.gantt-bar[data-gid]').forEach(bar => bind(bar, bar.dataset.gid, 'move'));
  $$('.ghandle[data-gid]').forEach(h => bind(h, h.dataset.gid, h.dataset.handle));
  $$('.gantt-track[data-gantt]').forEach(lane => {
    lane.addEventListener('dragover', e => { e.preventDefault(); lane.classList.add('over'); });
    lane.addEventListener('dragleave', () => lane.classList.remove('over'));
    lane.addEventListener('drop', async e => {
      e.preventDefault(); lane.classList.remove('over');
      let pl; try { pl = JSON.parse(e.dataTransfer.getData('text/plain')); } catch (err) { return; }
      const id = pl.id, handle = pl.handle;
      const span = Number(lane.dataset.span), day0 = Number(lane.dataset.day0);
      const rect = lane.getBoundingClientRect();
      let ratio = (e.clientX - rect.left) / rect.width; ratio = Math.max(0, Math.min(0.9999, ratio));
      const day = Math.max(day0, Math.min(day0 + span - 1, day0 + Math.floor(ratio * span)));
      const t = (WB.data.tasks || []).find(x => x.id === id); if (!t) return;
      const win = { start: day0, span };
      const cur = taskSpan(t, win);
      let sd = cur.sd, ed = cur.ed;
      if (handle === 'start') sd = Math.min(day, ed);
      else if (handle === 'end') ed = Math.max(day, sd);
      else { const len = cur.ed - cur.sd; sd = day; ed = Math.min(day0 + span - 1, day + len); }
      if (sd === cur.sd && ed === cur.ed) return;
      const sdS = dstr(sd), edS = dstr(ed);
      t.start_date = sdS; t.due_date = edS; t.due = dCn(edS);
      t.start_day = Number(sdS.slice(8, 10)); t.end_day = Number(edS.slice(8, 10));
      WB.projectDetail(WB.curProj);
      try { await api('/api/tasks/' + id, { method: 'PUT', body: { start_date: sdS, due_date: edS, due: t.due, start_day: t.start_day, end_day: t.end_day } }); track('看板拖拽', '甘特工期 ' + id + ' ' + dLabel(sdS) + '–' + dLabel(edS)); toast('工期已调整：' + dCn(sdS) + ' → ' + dCn(edS), 'ok'); }
      catch (err) { toast(err.message, 'err'); await refresh(); }
    });
  });
}
// 文件预览以前是个假占位（「演示环境，仅展示预览占位」）。文件本体在钉钉知识库，
// 页面只保存链接，所以这里不再做假预览，点文件卡片就是跳链接。
WB.preview = (name, url) => { if (url) window.open(url, '_blank', 'noopener'); };
// 项目里程碑：库里真存，项目详情里能建能删，日历上按日期画圈。
WB.loadMilestones = async pid => {
  const box = $('#proj-ms'); if (!box) return;
  try {
    const rows = await api('/api/projects/' + pid + '/milestones');
    box.innerHTML = (rows || []).length ? rows.map(x => `<div class="row" style="gap:10px;padding:8px 0;border-bottom:1px solid var(--line)"><span class="tag ${x.done ? 't-lime' : 't-grey'}" style="min-width:86px;justify-content:center">${esc(String(x.date || '').slice(0, 10))}</span><div style="flex:1"><div style="font-size:13px;${x.done ? 'opacity:.5;text-decoration:line-through' : ''}">${esc(x.title)}</div>${x.note ? `<div class="muted" style="font-size:11px">${esc(x.note)}</div>` : ''}</div><button class="btn btn-ghost btn-sm" onclick="WB.delMilestone('${x.id}','${pid}')">删除</button></div>`).join('') : '<div class="muted">暂无里程碑</div>';
  } catch (e) { box.innerHTML = '<div class="muted">里程碑读取失败</div>'; }
};
WB.addMilestone = async pid => {
  const d = (prompt('里程碑日期，例如 2026-10-15') || '').trim(); if (!d) return;
  const t = (prompt('里程碑标题') || '').trim(); if (!t) return;
  try { await api('/api/projects/' + pid + '/milestones', { method: 'POST', body: { date: d, title: t } }); WB.loadMilestones(pid); track('新建里程碑', t); }
  catch (e) { toast(e.message, 'err'); }
};
WB.delMilestone = async (id, pid) => {
  if (!confirm('删除该里程碑？')) return;
  try { await api('/api/milestones/' + id, { method: 'DELETE' }); WB.loadMilestones(pid); track('删除里程碑', id); }
  catch (e) { toast(e.message, 'err'); }
};

// 项目文档：正文在钉钉在线文档里，这里只存链接，点标题跳过去。
WB.loadDocs = async pid => {
  const box = $('#proj-docs'); if (!box) return;
  try {
    const rows = await api('/api/projects/' + pid + '/docs');
    box.innerHTML = (rows || []).length ? rows.map(x => `<div class="row" style="gap:10px;padding:10px 0;border-bottom:1px solid var(--line)"><span class="tag t-grey" style="min-width:72px;justify-content:center">${esc(x.type || '文档')}</span><div style="flex:1"><a href="${esc(x.url)}" target="_blank" rel="noopener" style="font-size:13px;font-weight:600">${esc(x.title)}</a>${x.status ? ` <span class="muted" style="font-size:11px">${esc(x.status)}</span>` : ''}${x.note ? `<div class="muted" style="font-size:11px">${esc(x.note)}</div>` : ''}</div><button class="btn btn-ghost btn-sm" onclick="WB.delDoc('${x.id}','${pid}')">移除</button></div>`).join('') : '<div class="muted">还没挂接文档</div>';
  } catch (e) { box.innerHTML = '<div class="muted">文档读取失败</div>'; }
};
WB.addDoc = async pid => {
  const t = (prompt('文档标题') || '').trim(); if (!t) return;
  const u = (prompt('钉钉在线文档链接') || '').trim(); if (!u) return;
  const ty = (prompt('类型（方案 / 需求 / 评审 / 交付物 / 其他）', '方案') || '其他').trim();
  try { await api('/api/projects/' + pid + '/docs', { method: 'POST', body: { title: t, url: u, type: ty } }); WB.loadDocs(pid); track('挂接项目文档', t); }
  catch (e) { toast(e.message, 'err'); }
};
WB.delDoc = async (id, pid) => {
  if (!confirm('只是把链接从这个项目移除，钉钉里的文档不动。继续？')) return;
  try { await api('/api/docs/' + id, { method: 'DELETE' }); WB.loadDocs(pid); track('移除项目文档', id); }
  catch (e) { toast(e.message, 'err'); }
};

// 工作台偏好是真的：存本地、当场生效
WB.togglePref = key => {
  const p = WB.prefsOf();
  p[key] = !p[key];
  try { localStorage.setItem('wb_prefs', JSON.stringify(p)); } catch (e) {}
  // 提醒开关还要同步到账号上，服务端推送前会看它
  if (key.indexOf('notif_') === 0) {
    api('/api/me/notif-prefs', { method: 'POST', body: { [key]: p[key] } }).catch(() => {});
  }
  WB.applyPrefs(); renderView();
};
// 试发一条到自己钉钉：先 dry_run 看内容，确认了再真发
WB.testPush = async (dry) => {
  try {
    const r = await api('/api/me/standup', { method: 'POST', body: { dry_run: !!dry } });
    if (dry) modal('这条会发到你钉钉', `<div class="card" style="background:var(--card2);white-space:pre-wrap;font-size:13px">${esc(JSON.stringify(r.payload || r, null, 2))}</div>`, '<button class="btn btn-ghost" onclick="WB.closeModal()">再看看</button><button class="btn btn-primary" style="width:auto" onclick="WB.closeModal();WB.testPush(false)">就这样发</button>');
    else toast(r && r.skipped ? ('没发出去：' + r.skipped) : (r && r.error ? ('发送失败：' + r.error) : '已发到你钉钉'));
  } catch (e) { toast(e.message, 'err'); }
};
WB.prefsOf = () => WB.prefs || (WB.prefs = (() => {
  const d = { notif_assign: true, notif_overdue: true, notif_standup: true, compact: false, light: false, hideWeekend: false };
  try { return Object.assign(d, JSON.parse(localStorage.getItem('wb_prefs') || '{}')); } catch (e) { return d; }
})());
WB.applyPrefs = () => {
  const p = WB.prefsOf();
  document.body.classList.toggle('compact', !!p.compact);
  document.body.classList.toggle('light', !!p.light);
  document.body.classList.toggle('hide-weekend', !!p.hideWeekend);
  if (!document.getElementById('wb-pref-style')) {
    const s = document.createElement('style'); s.id = 'wb-pref-style';
    s.textContent = [
      'body.compact .card{padding:14px}body.compact .grid{gap:12px}body.compact .sec-title{margin:14px 0 8px}body.compact .task-row{padding:8px 12px}',
      'body.hide-weekend .cal{grid-template-columns:repeat(5,minmax(0,1fr))}',
      // 浅色皮肤：整套颜色都是 CSS 变量，换一组值就换皮，不用改任何组件
      'body.light{--bg:#F4F4F6;--bg2:#EAEAEF;--card:#FFFFFF;--card2:#F3F3F7;--line:#E1E1E8;--ink:#17171B;--ink2:#55555F;--ink3:#8B8B97}',
      'body.light .modal,body.light .modal-h,body.light .modal-f{background:#fff}',
      'body.light .toast{box-shadow:0 10px 40px rgba(20,20,30,.14)}',
      'body.light .cbx.on span,body.light .cbx.on{background:#17171B}',
    ].join('\n');
    document.head.appendChild(s);
  }
};

// 设置页的「保存资料」以前只是弹个「演示环境」，现在真的写回账号表
WB.saveProfile = async () => {
  const name = (($('#set-name') || {}).value || '').trim();
  const title = (($('#set-title') || {}).value || '').trim();
  if (!name) return toast('姓名不能空着', 'err');
  try {
    await api('/api/me/profile', { method: 'POST', body: { name, title } });
    if (WB.data && WB.data.me) { WB.data.me.name = name; WB.data.me.title = title; }
    const i = (WB.data.members || []).find(x => x.id === ((WB.data.me || {}).id || (WB.me || {}).id));
    if (i) { i.name = name; i.title = title; }
    toast('资料已保存'); track('更新个人资料', name);
  } catch (e) { toast(e.message, 'err'); }
};

WB.openDoc = id => {
  // 以前这里是个假文档查看器（自带 KPI / 里程碑 / AB 表那套渲染，数据都是编的）。项目文档现在
  // 只存钉钉在线文档的链接，正文在钉钉里，所以这里只负责跳链接。下面那段旧渲染已无入口。
  const link = (WB.data.docLinks || []).find(x => x.id === id);
  if (link && link.url) { window.open(link.url, '_blank', 'noopener'); return; }
  toast('文档正文在钉钉里，请从项目详情点标题打开', 'err'); return;
  const b = d.body || {};
  const kpi = (b.kpi || []).map(k => `<div class="card" style="background:var(--card2);padding:14px"><div class="muted" style="font-size:11.5px">${esc(k.label)}</div><b class="num" style="font-size:22px;color:var(--lime)">${esc(k.value)}</b></div>`).join('');
  const ms = (b.milestones || []).map(m => `<div class="row" style="gap:12px;margin-bottom:10px"><span class="tag t-lime" style="min-width:66px;justify-content:center">${esc(m.day)}</span><span>${esc(m.text)}</span></div>`).join('');
  const bl = (b.bullets || []).map(x => `<li style="margin-bottom:7px;color:var(--ink2)">${esc(x)}</li>`).join('');
  let table = '';
  if (b.ab) table = `<table class="tbl" style="margin-top:14px"><thead><tr><th>方案</th><th>转化率</th><th>停留</th><th>跳出率</th></tr></thead><tbody>${b.ab.map(r => `<tr><td>${esc(r.name)}</td><td class="num">${r.conv}</td><td class="num">${r.stay}</td><td class="num">${r.bounce}</td></tr>`).join('')}</tbody></table>`;
  if (b.risks) table = `<table class="tbl" style="margin-top:14px"><thead><tr><th>风险项</th><th>等级</th><th>应对</th></tr></thead><tbody>${b.risks.map(r => `<tr><td>${esc(r.item)}</td><td>${statusTag(r.level === '高' ? '逾期' : '待回款').replace(/>.*</, '>' + r.level + '<')}</td><td>${esc(r.action)}</td></tr>`).join('')}</tbody></table>`;
  modal(d.title, `<div class="row" style="gap:8px;margin-bottom:16px">${statusTag(d.status)}<span class="tag t-grey">${esc(d.type)}</span></div>
    <div class="grid" style="grid-template-columns:repeat(4,1fr);gap:12px">${kpi}</div>
    ${ms ? `<div class="mini-h" style="margin-top:22px">里程碑时间轴</div>${ms}` : ''}
    ${bl ? `<div class="mini-h" style="margin-top:22px">关键要点</div><ul style="padding-left:18px">${bl}</ul>` : ''}${table}`,
    `<button class="btn btn-primary" style="width:auto" onclick="WB.closeModal()">已阅</button>`, true);
  track('打开演示文档', d.title);
};
WB.projectForm = (id, clientId) => {
  if (!can('project.create')) return toast(NEED_LEAD, 'err');
  const cOpts = (WB.data.clients || []).map(c => `<option value="${c.id}" ${clientId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const body = `<div class="grid" style="grid-template-columns:1fr 1fr;gap:14px">
    ${fld('项目名称', 'name', '')}${fld('编号(如 WEB)', 'code', '')}
    <div class="field"><label>归属客户 *</label><select id="cf-client_id"><option value="">请选择客户</option>${cOpts}</select></div>
    ${fld('截止日期', 'deadline', '9月01日')}
    ${fld('合同金额', 'contract_amount', 0)}${selFld('结算状态', 'billing_status', ['未结算', '待回款', '部分回款', '已结清'], '未结算')}
    ${fld('进度%', 'progress', 0)}${fld('剩余天数', 'days_left', 30)}</div>
    <p class="muted" style="font-size:12px;margin-top:6px">项目必须归属某客户，client_id 为必填项。</p>`;
  modal('新建项目', body, `<button class="btn btn-ghost" onclick="WB.closeModal()">取消</button><button class="btn btn-primary" style="width:auto" onclick="WB.saveProject()">创建项目</button>`);
};
WB.saveProject = async () => {
  const body = readForm(['name', 'code', 'client_id', 'deadline', 'contract_amount', 'billing_status', 'progress', 'days_left']);
  if (!body.name) return toast('项目名称必填', 'err');
  if (!body.client_id) return toast('必须选择归属客户', 'err');
  body.progress = Number(body.progress || 0); body.days_left = Number(body.days_left || 0); body.contract_amount = Number(body.contract_amount || 0);
  body.status = '进行中'; body.members = []; body.total = 0; body.done = 0; body.overdue = 0;
  try { await api('/api/projects', { method: 'POST', body }); track('新建项目', body.name); closeModal(); toast('项目已创建', 'ok'); await refresh(); }
  catch (e) { toast(e.status === 403 ? NEED_LEAD : e.message, 'err'); }
};

/* ================= 看板 ================= */
const LANES = [['todo', '待处理'], ['doing', '进行中'], ['review', '待评审'], ['done', '已完成']];
function kanban(cards) {
  return `<div class="kanban">${LANES.map(([lane, name]) => {
    const items = cards.filter(c => c.lane === lane);
    return `<div class="lane" data-lane="${lane}"><h4><span style="width:8px;height:8px;border-radius:50%;background:var(--${lane === 'done' ? 'green' : lane === 'review' ? 'orange' : lane === 'doing' ? 'blue' : 'ink3'})"></span>${name}<span class="cnt num">${items.length}</span></h4>${items.map(kcard).join('')}</div>`;
  }).join('')}</div>`;
}
function kcard(t) {
  const o = memberById(t.owner_id);
  return `<div class="kcard ${t.highlight ? 'hl' : ''}" draggable="true" data-id="${t.id}" onclick="WB.taskDetail('${t.id}')">
    <div class="row" style="justify-content:space-between;margin-bottom:8px"><span class="pill ${t.prio}">${t.prio}</span>${t.overdue && !t.done ? '<span class="tag t-orange">逾期</span>' : ''}</div>
    <div class="tt" style="font-size:13.5px;margin-bottom:8px">${esc(t.title)}</div>
    <div class="row wrap" style="gap:5px;margin-bottom:9px">${(t.tags || []).map(x => `<span class="tag t-grey">${esc(x)}</span>`).join('')}</div>
    <div class="row" style="justify-content:space-between;font-size:11.5px;color:var(--ink3)"><span class="num">${esc(t.sub || '')} · 📎${tStat(t).files} · 💬${tStat(t).comments}</span></div>
    <div class="row" style="justify-content:space-between;margin-top:10px;padding-top:9px;border-top:1px solid var(--line)">${avHtml(o, 24)}<span class="muted" style="font-size:11.5px">${esc(t.due || '')}</span></div></div>`;
}
function wireDrag() {
  $$('.kcard').forEach(card => {
    card.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', card.dataset.id); card.classList.add('drag'); });
    card.addEventListener('dragend', () => card.classList.remove('drag'));
  });
  $$('.lane').forEach(lane => {
    lane.addEventListener('dragover', e => { e.preventDefault(); lane.classList.add('over'); });
    lane.addEventListener('dragleave', () => lane.classList.remove('over'));
    lane.addEventListener('drop', async e => {
      e.preventDefault(); lane.classList.remove('over');
      const id = e.dataTransfer.getData('text/plain'); const to = lane.dataset.lane;
      const t = (WB.data.tasks || []).find(x => x.id === id); if (!t || t.lane === to) return;
      t.lane = to; renderView();
      try { await api('/api/tasks/move', { method: 'POST', body: { id, lane: to } }); track('看板拖拽', t.title + ' → ' + to); toast('已移动到「' + (LANES.find(l => l[0] === to) || [])[1] + '」', 'ok'); }
      catch (err) { toast(err.message, 'err'); await refresh(); }
    });
  });
}

/* ================= 日历 ================= */
// 日程以前只存「几号」，没有月份，老数据全挂在演示锚点那个月。现在表里补了 date 列（YYYY-MM-DD），
// 取值一律以 date 为准，老数据按锚点月还原 —— 这样翻到别的月份，不会把 8 月的安排重复显示出来。
const ymStr = (y, m) => y + '-' + String(m).padStart(2, '0');
const anchorYm = ymStr(YEAR, MONTH);
const evDate = e => e.date || (anchorYm + '-' + String(e.day || 1).padStart(2, '0'));
const evDay = e => Number(evDate(e).slice(8, 10));
const evInMonth = (e, y, m) => evDate(e).slice(0, 7) === ymStr(y, m);

// 任务的截止日以前也是「10月15日」这种文字，现在库里有 due_date（YYYY-MM-DD）了，优先用它；
// 老数据万一没有，就从文字里解析。没有日期的任务不画上日历。
const taskDate = t => {
  if (t.due_date) return t.due_date;
  const m = /(\d{1,2})月(\d{1,2})日/.exec(String(t.due || ''));
  return m ? ymStr(YEAR, Number(m[1])) + '-' + String(Number(m[2])).padStart(2, '0') : '';
};
const taskDay = t => Number(taskDate(t).slice(8, 10));
const taskInMonth = (t, y, m) => { const d = taskDate(t); return !!d && d.slice(0, 7) === ymStr(y, m); };

function viewCalendar() {
  const y = WB.calY, m = WB.calM, isAnchor = (y === YEAR && m === MONTH);
  const monthEvents = (WB.data.events || []).filter(e => evInMonth(e, y, m));
  const dayEvents = monthEvents.filter(e => evDay(e) === WB.calDay);
  const dayTasks = (WB.data.tasks || []).filter(t => taskInMonth(t, y, m) && taskDay(t) === WB.calDay);
  const notes = (WB.data.tasks || []).filter(t => t.due_date && !t.done)
    .sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)))
    .slice(0, 4)
    .map(t => ({ d: dCn(t.due_date), t: t.title }));
  return `<div class="grid" style="grid-template-columns:2fr 1fr">
    <div class="card"><div class="row" style="justify-content:space-between;margin-bottom:16px">
      <div class="row" style="gap:8px"><button class="btn btn-ghost btn-sm" onclick="WB.calShift(-1)">‹ 上月</button>
        <h3 style="font-size:16px;min-width:112px;text-align:center">${y} 年 ${m} 月</h3>
        <button class="btn btn-ghost btn-sm" onclick="WB.calShift(1)">下月 ›</button>
        <button class="btn btn-ghost btn-sm" onclick="WB.calToday()">今天</button></div>
      <span class="muted" style="font-size:12px">周一开头${isAnchor ? ' · 今天 ' + TODAY + ' 号' : ''}</span></div>
      <div class="cal" style="gap:8px">${bigCal(y, m)}</div></div>
    <div>
      <div class="card"><div class="row" style="justify-content:space-between;margin-bottom:12px"><b>${m} 月 ${WB.calDay} 日 日程</b>${can('event.create') ? `<button class="btn btn-ghost btn-sm" onclick="WB.newEvent(${WB.calDay})">+ 新建</button>` : ''}</div>
        ${dayEvents.length ? dayEvents.map(e => `<div class="row" style="gap:10px;margin-bottom:12px"><span style="width:4px;align-self:stretch;border-radius:3px;background:var(--${e.color === 'grey' ? 'ink3' : e.color})"></span><div style="flex:1"><b>${esc(e.time)} ${esc(e.title)}</b><div class="muted" style="font-size:12px">${esc(e.meta || '')}</div></div>${can('event.delete') ? `<button class="x" onclick="WB.delEvent('${e.id}')">✕</button>` : ''}</div>`).join('') : '<div class="muted">当天暂无日程</div>'}
      </div>
      <div class="card" style="margin-top:18px"><div class="row" style="justify-content:space-between;margin-bottom:12px"><b>当天到期任务</b><span class="muted" style="font-size:11.5px">${dayTasks.length} 项</span></div>
        ${dayTasks.length ? dayTasks.map(t => { const o = memberById(t.owner_id); return `<div class="row" style="gap:10px;margin-bottom:11px;cursor:pointer" onclick="WB.taskDetail('${t.id}')"><span class="pill ${t.prio}">${t.prio}</span><div style="flex:1"><div style="font-size:12.5px;${t.done ? 'opacity:.5;text-decoration:line-through' : ''}">${esc(t.title)}</div><div class="muted" style="font-size:11px">${esc(t.due || '')}${o && o.name ? ' · ' + esc(o.name) : ''}${t.done ? ' · 已完成' : ''}</div></div></div>`; }).join('') : '<div class="muted">当天没有到期任务</div>'}
      </div>
      ${isAnchor ? `<div class="card" style="margin-top:18px"><div class="mini-h">月度备注</div>${notes.map(n => `<div class="row" style="gap:10px;margin-bottom:11px"><span class="tag t-lime">${n.d}</span><span style="font-size:13px">${n.t}</span></div>`).join('')}</div>` : `<div class="card muted" style="margin-top:18px;font-size:12.5px">这个月共 ${monthEvents.length} 条日程。翻月用左上角的按钮，点「今天」回到 ${YEAR} 年 ${MONTH} 月。</div>`}
    </div></div>`;
}
function bigCal(y, m) {
  const first = new Date(y, m - 1, 1).getDay(); const lead = (first + 6) % 7;
  const days = new Date(y, m, 0).getDate();
  const isAnchor = (y === YEAR && m === MONTH);
  let out = ['一', '二', '三', '四', '五', '六', '日'].map(d => `<div class="dow">${d}</div>`).join('');
  for (let i = 0; i < lead; i++) out += '<div class="cell empty"></div>';
  const ms = {}; (WB.data.milestones || []).forEach(x => { ms[x.day] = x; });
  for (let d = 1; d <= days; d++) {
    const evs = (WB.data.events || []).filter(e => evInMonth(e, y, m) && evDay(e) === d);
    const tks = (WB.data.tasks || []).filter(t => taskInMonth(t, y, m) && taskDay(t) === d);
    const dots = evs.slice(0, 3).map(e => `<i style="background:var(--${e.color === 'grey' ? 'ink3' : e.color})"></i>`).join('')
      + tks.slice(0, 2).map(() => '<i style="background:transparent;border:1.5px solid var(--orange)"></i>').join('');
    const all = evs.concat(tks);
    const cap = all.length ? esc(all[0].title) + (all.length > 1 ? ' 等' + all.length + '项' : '') : '';
    out += `<div class="cell ${isAnchor && d === TODAY ? 'today' : ''} ${d === WB.calDay ? 'sel' : ''}" onclick="WB.pickCal(${d})"><span class="dn num">${d}</span>${isAnchor && ms[d] ? '<span class="msring"></span>' : ''}${cap ? `<span class="muted" style="font-size:10px;line-height:1.3;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:none">${cap}</span>` : ''}<span class="dots">${dots}</span></div>`;
  }
  return out;
}
WB.calShift = n => {
  let y = WB.calY, m = WB.calM + n;
  while (m < 1) { m += 12; y -= 1; }
  while (m > 12) { m -= 12; y += 1; }
  WB.calY = y; WB.calM = m;
  const max = new Date(y, m, 0).getDate();
  if (WB.calDay > max) WB.calDay = max;
  renderView();
};
WB.calToday = () => { WB.calY = YEAR; WB.calM = MONTH; WB.calDay = TODAY; renderView(); };
WB.pickCal = d => { WB.calDay = d; renderView(); };
WB.newEvent = day => {
  if (!can('event.create')) return toast(NEED_LEAD, 'err');
  const iso = ymStr(WB.calY, WB.calM) + '-' + String(day || 1).padStart(2, '0');
  const body = `<div class="grid" style="grid-template-columns:1fr 1fr;gap:14px">
    <div class="field" style="grid-column:1/3"><label>日期</label><input id="cf-date" type="date" value="${iso}"></div>
    ${fld('时间', 'time', '10:00')}
    <div class="field" style="grid-column:1/3"><label>标题</label><input id="cf-title"></div>
    <div class="field" style="grid-column:1/3"><label>说明</label><input id="cf-meta" placeholder="参与人 / 会议室"></div>
    ${selFld('颜色', 'color', ['lime', 'blue', 'orange', 'grey'], 'blue')}</div>`;
  modal('新建日程', body, `<button class="btn btn-ghost" onclick="WB.closeModal()">取消</button><button class="btn btn-primary" style="width:auto" onclick="WB.saveEvent()">创建</button>`);
};
WB.saveEvent = async () => {
  const b = readForm(['date', 'time', 'title', 'meta', 'color']);
  if (!b.date) return toast('日期必填', 'err');
  b.day = Number(b.date.slice(8, 10)); // day 留着，老的按「几号」查的接口还用它
  if (!b.title) return toast('标题必填', 'err');
  try {
    await api('/api/events', { method: 'POST', body: b }); track('新建日程', b.date + ' ' + b.title); closeModal(); toast('日程已创建', 'ok');
    WB.calY = Number(b.date.slice(0, 4)); WB.calM = Number(b.date.slice(5, 7)); WB.calDay = b.day;
    await refresh();
  }
  catch (e) { toast(e.status === 403 ? NEED_LEAD : e.message, 'err'); }
};
WB.delEvent = async id => {
  if (!can('event.delete')) return toast(NEED_LEAD, 'err');
  try { await api('/api/events/' + id, { method: 'DELETE' }); track('删除日程', id); toast('已删除', 'ok'); await refresh(); }
  catch (e) { toast(e.status === 403 ? NEED_LEAD : e.message, 'err'); }
};

/* ================= 任务 ================= */
function viewTasks() {
  const tf = WB.tfilters;
  let list = (WB.data.tasks || []).slice();
  if (tf.project) list = list.filter(t => t.project === tf.project);
  if (tf.owner) list = list.filter(t => t.owner_id === tf.owner);
  if (tf.prio) list = list.filter(t => t.prio === tf.prio);
  const projOpts = (WB.data.projects || []).map(p => `<option value="${p.id}" ${tf.project === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  const ownerOpts = (WB.data.members || []).map(m => `<option value="${m.id}" ${tf.owner === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
  const filterBar = `<div class="row wrap" style="gap:10px;margin-bottom:16px">
    <div class="seg"><button class="${WB.taskView === 'list' ? 'on' : ''}" onclick="WB.taskView='list';WB.rerender()">个人清单</button><button class="${WB.taskView === 'board' ? 'on' : ''}" onclick="WB.taskView='board';WB.rerender()">项目看板</button></div>
    <select style="max-width:160px" onchange="WB.tfilters.project=this.value;WB.rerender()"><option value="">全部项目</option>${projOpts}</select>
    <select style="max-width:130px" onchange="WB.tfilters.owner=this.value;WB.rerender()"><option value="">全部负责人</option>${ownerOpts}</select>
    <select style="max-width:110px" onchange="WB.tfilters.prio=this.value;WB.rerender()"><option value="">全部优先级</option>${['P0', 'P1', 'P2'].map(p => `<option ${tf.prio === p ? 'selected' : ''}>${p}</option>`).join('')}</select>
    <div class="spacer"></div>
    <button class="btn btn-primary btn-sm" onclick="WB.taskForm()">+ 新建任务</button></div>`;
  if (WB.taskView === 'board') {
    const boardCards = list.filter(t => t.lane);
    return filterBar + (boardCards.length ? kanban(boardCards) : '<div class="card muted">当前筛选下没有看板卡（看板卡属于「品牌官网改版」项目）</div>');
  }
  const personal = list;
  return filterBar + `<div>${personal.map(t => {
    const o = memberById(t.owner_id); const c = t.project ? clientById(projectById(t.project).client_id) : {};
    return `<div class="task-row ${t.done ? 'done' : ''} ${t.overdue && !t.done ? 'overdue' : ''}">
      <div class="cbx ${t.done ? 'on' : ''}" onclick="WB.toggleTask('${t.id}',${!t.done})">${t.done ? '<svg class="ic" style="width:13px;height:13px"><use href="#i-check"/></svg>' : ''}</div>
      <div style="flex:1;min-width:0"><div class="tt" style="cursor:pointer" onclick="WB.taskDetail('${t.id}')">${esc(t.title)}</div>
        <div class="row muted wrap" style="gap:8px;font-size:11.5px;margin-top:4px"><span class="pill ${t.prio}">${t.prio}</span><span>${t.project ? esc(projectById(t.project).name) : '个人任务'}</span>${c.name ? '<span>· ' + esc(c.name) + '</span>' : ''}<span>· 截止 ${esc(t.due || '')}</span>${t.sub ? '<span>· 子任务 ' + esc(t.sub) + '</span>' : ''}<span>· 📎${tStat(t).files} 💬${tStat(t).comments}</span></div></div>
      ${t.overdue && !t.done ? '<span class="tag t-orange">逾期</span>' : ''}${avHtml(o, 28)}</div>`;
  }).join('') || '<div class="card muted">无匹配任务</div>'}</div>`;
}
WB.toggleTask = async (id, done) => {
  const t = (WB.data.tasks || []).find(x => x.id === id); if (t) t.done = done;
  renderView();
  try { await api('/api/tasks/toggle', { method: 'POST', body: { id, done } }); track(done ? '完成任务' : '恢复任务', t ? t.title : id); }
  catch (e) { toast(e.message, 'err'); await refresh(); }
};
WB.taskDetail = id => {
  const t = (WB.data.tasks || []).find(x => x.id === id); if (!t) return;
  const o = memberById(t.owner_id); const p = t.project ? projectById(t.project) : {}; const c = p.client_id ? clientById(p.client_id) : {};
  const body = `<div class="row wrap" style="gap:8px;margin-bottom:16px"><span class="pill ${t.prio}">${t.prio}</span>${statusTag(t.done ? '已完成' : '进行中')}${t.overdue && !t.done ? '<span class="tag t-orange">逾期</span>' : ''}${(t.tags || []).map(x => `<span class="tag t-grey">${esc(x)}</span>`).join('')}</div>
    ${t.detail ? `<div class="card" style="background:var(--card2);padding:14px;font-size:13px;line-height:1.75;color:var(--ink2);margin-bottom:10px">${esc(t.detail)}</div>` : ''}
    ${[['所属项目', p.name || '个人任务'], ['所属客户', c.name || '—'], ['发起人', (memberById(t.creator_id) || {}).name || '—'], ['执行人', o.name], ['截止日期', t.due || '—'], ['看板泳道', t.lane || '个人清单'], ['文件数', tStat(t).files], ['评论数', tStat(t).comments]].map(([k, v]) => `<div class="row" style="justify-content:space-between;padding:8px 0;border-bottom:1px solid rgba(42,42,50,.5);font-size:13px"><span class="muted">${k}</span><b>${esc(v)}</b></div>`).join('')}
    <div class="mini-h" style="margin-top:18px">子任务 <span class="muted" style="font-size:11px">任务拆成几步，各有各的执行人和截止日</span></div>
    <div id="sub-box"><div class="card" style="background:var(--card2);padding:14px;font-size:13px;color:var(--ink3)">加载中…</div></div>
    <div class="row" style="gap:8px;margin-top:10px"><input id="st-in" placeholder="子任务标题" style="flex:1"><button class="btn btn-primary btn-sm" style="width:auto" onclick="WB.addSubtask('${id}')">加一步</button></div>
    <div class="mini-h" style="margin-top:18px">评论</div>
    <div id="task-comments"><div class="card" style="background:var(--card2);padding:14px;font-size:13px;color:var(--ink3)">加载中…</div></div>
    <div class="row" style="gap:8px;margin-top:10px"><input id="cm-in" placeholder="写条评论…" style="flex:1"><button class="btn btn-primary btn-sm" style="width:auto" onclick="WB.addComment('${id}')">发表</button></div>
    <div class="mini-h" style="margin-top:18px">附件（钉钉知识库）</div>
    <div id="task-files"><div class="card" style="background:var(--card2);padding:14px;font-size:13px;color:var(--ink3)">加载中…</div></div>
    <div class="row" style="gap:8px;margin-top:10px"><input id="tf-title" placeholder="附件标题" style="flex:1"><input id="tf-in" placeholder="钉钉知识库文档链接" style="flex:1"><button class="btn btn-primary btn-sm" style="width:auto" onclick="WB.addFile('${id}')">挂接</button></div>
    <p class="muted" style="font-size:11.5px;margin-top:8px">文件不上传到这里，存在钉钉知识库。这里只记链接，点标题跳过去看。</p>`;
  modal(t.title, body, `<button class="btn btn-ghost" onclick="WB.taskForm('${id}')">编辑</button>${can('task.delete') ? `<button class="btn btn-danger" onclick="WB.delTask('${id}')">删除</button>` : ''}<button class="btn btn-primary" style="width:auto" onclick="WB.closeModal()">关闭</button>`);
  WB.loadComments(id); WB.loadFiles(id); WB.loadSubtasks(id);
};

// 子任务：一个任务拆成几步，各自有执行人和截止日
WB.loadSubtasks = async taskId => {
  const box = $('#sub-box'); if (!box) return;
  try {
    const rows = await api('/api/tasks/' + taskId + '/subtasks') || [];
    WB.subs = rows;
    box.innerHTML = rows.length ? rows.map(s => `
      <div class="row" style="gap:9px;padding:9px 0;border-bottom:1px solid rgba(42,42,50,.5)">
        <button class="cbx ${s.done ? 'on' : ''}" onclick="WB.toggleSubtask('${s.id}',${!s.done})"><span style="font-size:12px">${s.done ? '✓' : ''}</span></button>
        <div style="flex:1;font-size:13px;${s.done ? 'text-decoration:line-through;color:var(--ink3)' : ''}">${esc(s.title)}</div>
        <div class="muted" style="font-size:11px">${esc((memberById(s.owner_id) || {}).name || '未指派')}${s.due_date ? ' · ' + esc(s.due_date) : ''}</div>
        ${can('task.delete') ? `<button class="ico-btn" style="width:26px;height:26px" onclick="WB.delSubtask('${s.id}')">✕</button>` : ''}
      </div>`).join('') : '<div class="muted" style="font-size:12.5px">还没有子任务。想把这任务拆成几步就在这儿加。</div>';
    const done = rows.filter(s => s.done).length;
    const prog = $('#sub-prog'); if (prog) prog.textContent = done + '/' + rows.length;
  } catch (e) { box.innerHTML = '<div class="muted">子任务读取失败</div>'; }
};
WB.addSubtask = async taskId => {
  const el = $('#st-in'); const title = ((el || {}).value || '').trim();
  if (!title) return toast('子任务标题不能为空', 'err');
  try { await api('/api/tasks/' + taskId + '/subtasks', { method: 'POST', body: { title } }); el.value = ''; WB.loadSubtasks(taskId); track('新建子任务', title); } catch (e) { toast(e.message, 'err'); }
};
WB.toggleSubtask = async (sid, done) => {
  try { await api('/api/subtasks/' + sid, { method: 'PATCH', body: { done } }); WB.loadSubtasks((WB.subs || []).find(s => s.id === sid)?.task_id || ''); } catch (e) { toast(e.message, 'err'); }
};
WB.delSubtask = async sid => {
  if (!confirm('删掉这一步？')) return;
  const s = (WB.subs || []).find(x => x.id === sid);
  try { await api('/api/subtasks/' + sid, { method: 'DELETE' }); if (s) WB.loadSubtasks(s.task_id); } catch (e) { toast(e.message, 'err'); }
};

// 任务评论：库里真存，页面能看能发。以前这里印的是一句写死的假评论。
// 任务附件：文件在钉钉知识库里，这里只存链接，不上传文件。
WB.loadFiles = async taskId => {
  const box = $('#task-files'); if (!box) return;
  try {
    const rows = await api('/api/tasks/' + taskId + '/files');
    box.innerHTML = (rows || []).length ? rows.map(c => `<div class="row" style="gap:10px;padding:9px 0;border-bottom:1px solid var(--line)"><a href="${esc(c.url)}" target="_blank" rel="noopener" style="flex:1;font-size:13px">${esc(c.title)}</a><button class="btn btn-ghost btn-sm" onclick="WB.delFile('${c.id}','${taskId}')">移除</button></div>`).join('') : '<div class="card" style="background:var(--card2);padding:14px;font-size:13px;color:var(--ink3)">暂无附件</div>';
  } catch (e) { box.innerHTML = '<div class="muted">附件读取失败</div>'; }
};
WB.addFile = async taskId => {
  const t = (($('#tf-title') || {}).value || '').trim();
  const u = (($('#tf-in') || {}).value || '').trim();
  if (!t || !u) return toast('附件标题和钉钉知识库链接都要填', 'err');
  try { await api('/api/tasks/' + taskId + '/files', { method: 'POST', body: { title: t, url: u } }); $('#tf-title').value = ''; $('#tf-in').value = ''; WB.loadFiles(taskId); track('挂接任务附件', t); }
  catch (e) { toast(e.message, 'err'); }
};
WB.delFile = async (id, taskId) => {
  if (!confirm('只是把链接从这个任务移除，钉钉知识库里的文件不动。继续？')) return;
  try { await api('/api/files/' + id, { method: 'DELETE' }); WB.loadFiles(taskId); track('移除任务附件', id); }
  catch (e) { toast(e.message, 'err'); }
};

WB.loadComments = async taskId => {
  const box = $('#task-comments'); if (!box) return;
  try {
    const rows = await api('/api/tasks/' + taskId + '/comments');
    box.innerHTML = (rows || []).length ? rows.map(c => {
      const u = memberById(c.user_id) || {};
      return `<div class="card" style="background:var(--card2);padding:12px;font-size:13px;margin-bottom:8px"><div class="row" style="justify-content:space-between;margin-bottom:4px"><b style="font-size:12px">${esc(u.name || '—')}</b><span class="muted" style="font-size:11px">${esc(String(c.created_at || '').slice(0, 10))}</span></div><div style="color:var(--ink2)">${esc(c.body)}</div></div>`;
    }).join('') : '<div class="card" style="background:var(--card2);padding:14px;font-size:13px;color:var(--ink3)">暂无评论</div>';
  } catch (e) { box.innerHTML = '<div class="muted">评论读取失败</div>'; }
};
WB.addComment = async taskId => {
  const el = $('#cm-in'); const body = ((el && el.value) || '').trim(); if (!body) return toast('评论内容必填', 'err');
  try { await api('/api/tasks/' + taskId + '/comments', { method: 'POST', body: { body } }); if (el) el.value = ''; WB.loadComments(taskId); track('发表评论', taskId); }
  catch (e) { toast(e.message, 'err'); }
};
WB.taskForm = id => {
  const t = id ? (WB.data.tasks || []).find(x => x.id === id) || {} : {};
  const projOpts = ['<option value="">个人任务</option>'].concat((WB.data.projects || []).map(p => `<option value="${p.id}" ${t.project === p.id ? 'selected' : ''}>${esc(p.name)}</option>`)).join('');
  const ownerOpts = (WB.data.members || []).map(m => `<option value="${m.id}" ${(t.owner_id || WB.me.id) === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
  // 发起人和执行人分开记：不是同一个人就算一次协作
  const creatorOpts = (WB.data.members || []).map(m => `<option value="${m.id}" ${(t.creator_id || WB.me.id) === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
  const body = `<div class="grid" style="grid-template-columns:1fr 1fr;gap:14px">
    <div class="field" style="grid-column:1/3"><label>标题（概要，一两句话说清做什么）</label><input id="cf-title" value="${esc(t.title || '')}"></div>
    <div class="field" style="grid-column:1/3"><label>详情</label><textarea id="cf-detail" rows="3" placeholder="展开说背景、口径、参与人、注意点">${esc(t.detail || '')}</textarea></div>
    <div class="field"><label>所属项目</label><select id="cf-project">${projOpts}</select></div>
    <div class="field"><label>发起人（谁提出来的）</label><select id="cf-creator_id">${creatorOpts}</select></div>
    <div class="field"><label>执行人（谁来做）</label><select id="cf-owner_id">${ownerOpts}</select></div>
    ${selFld('优先级', 'prio', ['P0', 'P1', 'P2'], t.prio || 'P1')}${fld('截止日期（10月15日 或 2026-10-15）', 'due', t.due || '')}
    ${fld('标签(逗号分隔)', 'tags', (t.tags || []).join(','))}</div>`;
  modal(id ? '编辑任务' : '新建任务', body, `<button class="btn btn-ghost" onclick="WB.closeModal()">取消</button><button class="btn btn-primary" style="width:auto" onclick="WB.saveTask('${id || ''}')">保存</button>`);
};
WB.saveTask = async id => {
  const b = readForm(['title', 'detail', 'project', 'owner_id', 'creator_id', 'prio', 'due', 'tags']);
  if (!b.title) return toast('标题必填', 'err');
  const dd = taskDate({ due: b.due });
  const old = id ? (WB.data.tasks || []).find(x => x.id === id) : null;
  const body = { title: b.title, detail: b.detail || '', project: b.project || '', owner_id: b.owner_id, creator_id: b.creator_id || '', prio: b.prio, due: b.due, due_date: dd, start_date: (old && old.start_date) ? old.start_date : (dd ? dstr(dnum(dd) - 2) : ''), tags: b.tags ? b.tags.split(',').map(s => s.trim()).filter(Boolean) : [] };
  try {
    if (id) await api('/api/tasks/' + id, { method: 'PUT', body });
    else await api('/api/tasks', { method: 'POST', body });
    track(id ? '编辑任务' : '新建任务', body.title); closeModal(); toast('已保存', 'ok'); await refresh();
  } catch (e) { toast(e.message, 'err'); }
};
WB.delTask = async id => {
  if (!can('task.delete')) return toast(NEED_LEAD, 'err');
  if (!confirm('确认删除该任务？')) return;
  try { await api('/api/tasks/' + id, { method: 'DELETE' }); track('删除任务', id); closeModal(); toast('已删除', 'ok'); await refresh(); }
  catch (e) { toast(e.status === 403 ? NEED_LEAD : e.message, 'err'); }
};

/* ================= 成员 ================= */
function viewMembers() {
  const load = {}; ((WB.data.metrics || {}).load || []).forEach(l => { load[l.id] = l; });
  return `<div class="muted" style="margin-bottom:14px;font-size:12.5px">点卡片看这个人负责和参与的项目、手上的任务。</div>
  <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(240px,1fr))">${(WB.data.members || []).map(m => {
    const l = load[m.id] || { load: 0, tasks: 0, open: 0, late: 0 };
    return `<div class="card" style="cursor:pointer" onclick="WB.memberDetail('${m.id}')"><div class="row" style="gap:12px"><div style="position:relative">${avHtml(m, 48)}<span style="position:absolute;bottom:1px;right:1px;width:12px;height:12px;border-radius:50%;background:${m.online ? 'var(--green)' : 'var(--ink3)'};border:2px solid var(--card)"></span></div>
      <div style="flex:1"><b style="font-size:15px">${esc(m.name)}</b>${m.role === 'admin' ? ' <span class="tag t-lime">负责人</span>' : ''}<div class="muted" style="font-size:12px">${esc(m.title)}</div><div class="muted" style="font-size:11px">${m.online ? '在线' : (m.last_active ? '最近活跃 ' + esc(String(m.last_active).slice(5, 16).replace('T', ' ')) : '还没有操作记录')}</div></div></div>
      <div style="margin-top:16px"><div class="row" style="justify-content:space-between;font-size:12px;margin-bottom:6px"><span class="muted">负载</span><b class="num" style="color:${l.load > 90 ? 'var(--orange)' : 'var(--ink)'}">${l.load}%</b></div><div class="bar"><i class="${l.load > 90 ? 'warn' : ''}" style="width:${l.load}%"></i></div>
      <div class="row" style="justify-content:space-between;margin-top:12px;font-size:12px;color:var(--ink3)"><span>任务 ${l.tasks || 0}</span><span>待推进 ${l.open || 0}</span><span>超期 ${l.late || 0}</span></div></div></div>`;
  }).join('')}</div>`;
}

// 以人为维度看：负责的项目 / 参与的项目 / 手上的任务。数据全部来自库里已有的项目和任务。
WB.memberDetail = id => {
  const m = (WB.data.members || []).find(x => x.id === id); if (!m) return;
  WB.view = 'members';
  const l = ((WB.data.metrics || {}).load || []).find(x => x.id === id) || { load: 0, tasks: 0, open: 0, late: 0 };
  const inProj = p => {
    if (p.owner_id === id) return true;
    const raw = p.members || p.member_ids || [];
    const arr = Array.isArray(raw) ? raw : (() => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } })();
    return arr.includes(id);
  };
  const allProj = (WB.data.projects || []).filter(inProj);
  const ownedProj = allProj.filter(p => p.owner_id === id);
  const joinProj = allProj.filter(p => p.owner_id !== id);
  const myTasks = (WB.data.tasks || []).filter(t => t.owner_id === id);
  const openTasks = myTasks.filter(t => !t.done);
  const doneTasks = myTasks.filter(t => t.done);

  const projRow = p => `<div class="task-row" style="cursor:pointer" onclick="WB.projectDetail('${p.id}')">
    <div style="flex:1;min-width:0"><div class="tt">${esc(p.name)}</div>
      <div class="row muted" style="gap:8px;font-size:11.5px;margin-top:3px">${p.client_id ? esc((clientById(p.client_id) || {}).name || '') + ' · ' : ''}${p.deadline ? '截止 ' + esc(String(p.deadline).slice(0, 10)) : '未定截止'}</div></div>
    <span class="tag t-grey">${p.owner_id === id ? '负责' : '参与'}</span></div>`;

  $('#view').innerHTML = `
  <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:18px">
    <div class="row" style="gap:14px">${avHtml(m, 56)}<div><b style="font-size:20px">${esc(m.name)}</b>${m.role === 'admin' ? ' <span class="tag t-lime">负责人</span>' : ''}<div class="muted" style="font-size:12.5px">${esc(m.title || '')}</div></div></div>
    <button class="btn btn-ghost btn-sm" onclick="WB.go('members')">← 回成员列表</button>
  </div>
  <div class="grid" style="grid-template-columns:repeat(4,1fr);margin-bottom:20px">
    ${[['负载', l.load + '%'], ['负责项目', ownedProj.length], ['参与项目', joinProj.length], ['手头任务', openTasks.length + ' 待推进 / ' + doneTasks.length + ' 已完成']].map(([k, v]) => `<div class="card" style="padding:18px"><div class="muted" style="font-size:12px">${k}</div><b class="num" style="font-size:22px">${v}</b></div>`).join('')}
  </div>
  <div class="grid" style="grid-template-columns:1fr 1fr">
    <div>
      <div class="sec-title">负责的项目 <span class="tag t-grey">${ownedProj.length}</span></div>
      ${ownedProj.map(projRow).join('') || '<div class="card muted">没有作为负责人的项目</div>'}
      <div class="sec-title">参与的项目 <span class="tag t-grey">${joinProj.length}</span></div>
      ${joinProj.map(projRow).join('') || '<div class="card muted">没有参与别的项目</div>'}
    </div>
    <div>
      <div class="sec-title">执行的任务 <span class="tag t-grey">待推进 ${openTasks.length}</span></div>
      ${openTasks.slice(0, 12).map(taskRow).join('') || '<div class="card muted">手头没有待推进的任务</div>'}
      ${doneTasks.length ? `<div class="sec-title">已完成 <span class="tag t-grey">${doneTasks.length}</span></div>` : ''}
      ${doneTasks.slice(0, 8).map(taskRow).join('')}
    </div>
  </div>`;
  fixAv($('#view'));
};

/* ================= 数据(admin) ================= */
function viewInsights() {
  const m = WB.data.metrics || {};
  const mx = Math.max.apply(null, m.weekBars || [1]);
  return `
  <div class="grid" style="grid-template-columns:repeat(5,1fr);margin-bottom:20px">
    ${[['任务总数', m.tasksTotal || 0, ''], ['已完成', m.tasksDone, ''], ['待推进', m.weekGoal || 0, ''], ['超期项', m.overdueCount, 'var(--orange)'], ['签约客户', m.signedClients || 0, ''], ['协作次数', m.collab === undefined ? 0 : m.collab, ''], ['按时交付率', m.onTime === undefined ? '—' : m.onTime, '']].map(([k, v, c]) => `<div class="card" style="padding:18px"><div class="muted" style="font-size:12px">${k}</div><b class="num" style="font-size:26px;${c ? 'color:' + c : ''}">${v}</b></div>`).join('')}
  </div>
  <div class="muted" style="font-size:11.5px;margin:-10px 0 18px">这里每一格都是从库里现算的。协作次数 = 发起人和执行人不是同一个人、并且已经做完的任务数；按时交付率 = 按时完成没逾期的任务 ÷ 总任务数。回复速度还是没有数据来源，不放。</div>
  <div class="grid" style="grid-template-columns:1.4fr 1fr">
    <div class="card"><div class="mini-h">每周任务量（按截止日归到周）</div>
      <div class="row" style="align-items:flex-end;gap:12px;height:180px;padding-top:10px">${(m.weekBars || []).map((v, i, a) => `<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:6px;height:100%;justify-content:flex-end"><b class="num" style="font-size:12px">${v}</b><div style="width:100%;border-radius:9px 9px 4px 4px;height:${mx ? (v / mx) * 100 : 0}%;background:${i === a.length - 1 ? 'var(--lime)' : 'var(--card2)'}"></div><span class="muted" style="font-size:10px;white-space:nowrap">${(m.weekLabels || [])[i] || ''}</span></div>`).join('') || '<div class="muted">还没有带截止日期的任务</div>'}</div>
      <div class="muted" style="font-size:12px;margin-top:10px">${(m.weekBars || []).length >= 2 ? `最后一周比上一周 <b style="color:${(m.weekDelta || 0) >= 0 ? 'var(--lime)' : 'var(--red)'}">${(m.weekDelta || 0) >= 0 ? '+' : ''}${m.weekDelta || 0}%</b>` : '数据还不够两周，暂不比较'}</div></div>
    <div class="card"><div class="mini-h">成员负载分布</div>${(m.load || []).slice().sort((a, b) => b.load - a.load).map(l => `<div style="margin-bottom:12px"><div class="row" style="justify-content:space-between;font-size:12.5px;margin-bottom:5px"><span>${esc(l.name)} <span class="muted" style="font-size:11px">未完成 ${l.open || 0}${l.late ? ' · 超期 ' + l.late : ''}</span></span><b class="num" style="color:${l.load > 90 ? 'var(--orange)' : 'var(--ink)'}">${l.load}%</b></div><div class="bar"><i class="${l.load > 90 ? 'warn' : ''}" style="width:${l.load}%"></i></div></div>`).join('') || '<div class="muted">还没有成员数据</div>'}
      <div class="muted" style="font-size:11px">负载 50% 是团队平均水平，100% 是两倍于平均。</div></div>
  </div>
  <div class="sec-title">客户与回款指标</div>
  <div class="grid" style="grid-template-columns:repeat(5,1fr)">
    ${[['签约客户数', m.signedClients], ['合同总额', money((WB.data.projects || []).reduce((a, p) => a + Number(p.contract_amount || 0), 0))], ['已回款', money(m.receivedAmount)], ['待回款', money(m.pendingAmount)], ['逾期结算', m.overdueSettle]].map(([k, v]) => `<div class="card" style="padding:18px"><div class="muted" style="font-size:12px">${k}</div><b class="num" style="font-size:22px">${v}</b></div>`).join('')}
  </div>`;
}

/* ================= 设置 ================= */
function viewSettings() {
  // 用 bootstrap 里的 me（每次 refresh 都是最新的，带 avatar_url）；WB.me 只在页面加载时取一次，会过期
  const m = WB.data.me || WB.me;
  // 通知开关以前是三个假开关（点了只在本地翻个样式）。现在如实标注状态。
  const prefs = WB.prefs || (WB.prefs = (() => {
    const d = { notif_assign: true, notif_overdue: true, notif_standup: true, compact: false, light: false, hideWeekend: false };
    try { return Object.assign(d, JSON.parse(localStorage.getItem('wb_prefs') || '{}')); } catch (e) { return d; }
  })());
  const toggles = [['任务指派提醒', 'notif_assign', '有任务分给我、还没做完'], ['逾期预警', 'notif_overdue', '我的任务过了截止日'], ['每日站会摘要', 'notif_standup', '今天到期和昨天完成的']];
  const sw = (label, on, fn) => `<div class="row" style="justify-content:space-between;padding:12px 0;border-bottom:1px solid rgba(42,42,50,.5)"><span>${label}${fn ? '' : ' <span class="muted" style="font-size:11px">' + esc(on) + '</span>'}</span><button class="cbx ${fn && prefs[fn] ? 'on' : ''}" style="width:42px;height:24px;border-radius:999px;justify-content:${fn && prefs[fn] ? 'flex-end' : 'flex-start'};padding:0 3px" ${fn ? `onclick="WB.togglePref('${fn}')"` : 'disabled style="width:42px;height:24px;border-radius:999px;opacity:.45;cursor:not-allowed"'}><span style="width:18px;height:18px;border-radius:50%;background:${fn && prefs[fn] ? '#0E0E10' : 'var(--ink3)'}"></span></button></div>`;
  const pRow = (label, key, note) => `<div class="row" style="justify-content:space-between;padding:12px 0;border-bottom:1px solid rgba(42,42,50,.5)"><span>${label}${note ? ' <span class="muted" style="font-size:11px">' + esc(note) + '</span>' : ''}</span><button class="cbx ${prefs[key] ? 'on' : ''}" style="width:42px;height:24px;border-radius:999px;justify-content:${prefs[key] ? 'flex-end' : 'flex-start'};padding:0 3px" onclick="WB.togglePref('${key}')"><span style="width:18px;height:18px;border-radius:50%;background:${prefs[key] ? '#0E0E10' : 'var(--ink3)'}"></span></button></div>`;
  return `<div class="grid" style="grid-template-columns:1fr 1fr">
    <div class="card"><div class="mini-h">账号信息</div>
      <div class="row" style="gap:14px;margin-bottom:16px">${avHtml(m, 56)}<div><b style="font-size:17px">${esc(m.name)}</b> ${m.role === 'admin' ? '<span class="tag t-lime">负责人 admin</span>' : '<span class="tag t-blue">成员 member</span>'}<div class="muted" style="font-size:12.5px">${esc(m.title || '')} · @${esc(m.account)}</div></div></div>
      ${(() => { const mm = (WB.data.members || []).find(x => x.id === m.id) || {}; return mm.dingtalk_name ? `<div class="row" style="gap:8px;margin-bottom:16px;font-size:12.5px"><span class="tag t-blue">钉钉已绑定</span><span class="muted">${esc(mm.dingtalk_name)}${mm.dingtalk_jobno ? ' · 工号 ' + esc(mm.dingtalk_jobno) : ''}</span></div>` : '<div class="row" style="gap:8px;margin-bottom:16px;font-size:12.5px"><span class="tag t-grey">钉钉未绑定</span><span class="muted">花名册未匹配到钉钉身份，需要用钉钉扫码登录并绑定</span></div>'; })()}
      <div class="field"><label>姓名 / 花名</label><input id="set-name" value="${esc(m.name)}"></div>
      <div class="field"><label>岗位</label><input id="set-title" value="${esc(m.title || '')}"></div>
      <div class="row" style="gap:10px"><button class="btn btn-primary btn-sm" style="width:auto" onclick="WB.saveProfile()">保存资料</button><button class="btn btn-danger btn-sm" onclick="WB.logout()">退出登录</button></div>
    </div>
    <div><div class="card"><div class="mini-h">提醒开关（站内显示 + 推到你钉钉）</div>${toggles.map(t => pRow(t[0], t[1], t[2])).join('')}<div class="muted" style="font-size:11.5px;margin-top:10px">打开哪个就在总览显示哪一类，并且推到你钉钉。默认全关，不打开不会打扰你。开关存在你的账号上，换台电脑也认。</div>
      <div class="row" style="gap:8px;margin-top:14px"><button class="btn btn-ghost btn-sm" onclick="WB.testPush(true)">先看一眼要发什么</button><button class="btn btn-primary btn-sm" style="width:auto" onclick="WB.testPush(false)">现在发一条给我</button></div>
      <div class="muted" style="font-size:11px;margin-top:8px">注意：钉钉机器人主动发单聊，一般要求你先跟这个机器人有过会话。第一次发之前先在钉钉里找到它说句话。</div></div>
      <div class="card" style="margin-top:18px"><div class="mini-h">工作台偏好（存在你这台机器上）</div>${pRow('紧凑布局', 'compact', '卡片间距收紧，一屏多放点')}${pRow('周末隐藏', 'hideWeekend', '日历只排周一到周五')}${pRow('浅色主题', 'light', '换一套浅色皮肤')}</div></div>
  </div>`;
}
WB.toastMsg = m => toast(m);

/* ================= MCP 接入（员工自助） ================= */
WB.myTokenPlain = '';                       // 刚生成、尚未隐藏的 Token 明文（只活在当前页面）
WB._copy = {};                              // 复制按钮的文本登记表（避免把长文本塞进 onclick 属性）
let _copySeq = 0;
WB.mcpEndpoint = () => location.origin + '/mcp';

WB.copyText = async (t, label) => {
  if (!t) return toast('没有可复制的内容', 'err');
  try { await navigator.clipboard.writeText(t); return toast((label || '内容') + '已复制', 'ok'); } catch (e) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    toast((label || '内容') + '已复制', 'ok');
  } catch (e) { toast('复制失败，请手动选中复制', 'err'); }
};

function codeBox(text, label) {
  const k = 'cb' + (++_copySeq);
  WB._copy[k] = text;
  return `<div style="position:relative;margin-top:8px">
    <pre style="background:var(--card2);border:1px solid var(--line);border-radius:12px;padding:13px 96px 13px 13px;overflow:auto;font-size:12px;line-height:1.7;color:var(--ink2);margin:0;max-height:340px"><code>${esc(text)}</code></pre>
    <button class="btn btn-ghost btn-sm" style="position:absolute;top:8px;right:8px;width:auto" onclick="WB.copyText(WB._copy['${k}'],'${label || '内容'}')">复制</button>
  </div>`;
}

WB.mcpConfig = () => JSON.stringify({
  mcpServers: {
    'project-workbench': {
      type: 'http',
      url: WB.mcpEndpoint(),
      headers: { Authorization: 'Bearer ' + (WB.myTokenPlain || (WB.data.mcp && WB.data.mcp.selfToken && WB.data.mcp.selfToken.token) || '把这一段换成你的 TOKEN') },
    },
  },
}, null, 2);

WB.genMyToken = async () => {
  if (!confirm('生成后旧的 Token 会立即失效，所有已配置的 Agent 都要换成新的。继续？')) return;
  try {
    const r = await api('/api/my/mcp-access', { method: 'POST' });
    WB.myTokenPlain = r.token;
    await refresh();
    WB.rerender();
    toast('已生成，请立即复制保存', 'ok');
  } catch (e) { toast(e.message, 'err'); }
};

function viewMcp() {
  WB._copy = {};                            // 每次重渲染清空复制登记表，避免无限增长
  const m = WB.data.mcp || { tools: [], selfToken: null, role: 'member', permCount: 0 };
  const me = WB.data.me || {};
  const ep = WB.mcpEndpoint();
  const tok = WB.myTokenPlain || (m.selfToken && m.selfToken.token) || '';
  const okTools = m.tools.filter(t => t.allowed);
  const noTools = m.tools.filter(t => !t.allowed);

  // 各家客户端的配置片段（Token 已填好）。千问办公用 staticHeaders，WorkBuddy / 豆包工作用 headers。
  const tk = tok || '你的TOKEN';
  const wrap = (extra) => JSON.stringify({ mcpServers: { 'project-workbench': Object.assign({ type: 'streamable-http', url: ep }, extra) } }, null, 2);
  const qwJson = wrap({ staticHeaders: { Authorization: 'Bearer ' + tk } });
  const wbJson = wrap({ headers: { Authorization: 'Bearer ' + tk }, disabled: false });
  const dbJson = wrap({ headers: { Authorization: 'Bearer ' + tk }, timeout: 60 });

  const tokenCard = `
    <div class="card" style="border-color:var(--lime)">
      <div class="mini-h" style="color:var(--lime)">你的 Token</div>
      ${tok
        ? `<div style="background:var(--card2);word-break:break-all;font-family:ui-monospace,Consolas,monospace;font-size:13px;color:var(--lime);padding:13px;border-radius:12px">${esc(tok)}</div>`
        : `<p class="muted" style="font-size:12.5px;line-height:1.8">还没有领过。<br>点下面的按钮生成一把<b>只属于你</b>的 Token —— 它的权限永远等于你账号的权限，管理员调整你的权限后即时生效，<b>你不需要更换 Token</b>。</p>`}
      <div class="row wrap" style="gap:8px;margin-top:12px">
        <button class="btn btn-primary btn-sm" style="width:auto" onclick="WB.copyText(WB._copy['tok'],'Token')">复制 Token</button>
        <button class="btn btn-ghost btn-sm" style="width:auto" onclick="WB.copyText(WB.mcpConfig(),'完整配置')">复制完整配置</button>
        <button class="btn btn-ghost btn-sm" style="width:auto" onclick="WB.genMyToken()">${tok ? '重新生成 Token' : '生成 Token'}</button>
      </div>
      <p class="muted" style="font-size:11.5px;margin-top:10px">${tok && m.selfToken ? `这把 Token ${m.selfToken.active ? '<span class="tag t-green">启用中</span>' : '<span class="tag t-grey">已停用</span>'}，最近调用：${esc((m.selfToken.last_used_at || '从未调用').toString().replace('T', ' ').slice(0, 16))}。<br>` : ''}怀疑泄露就点重新生成，旧的会立即失效，所有已配置的 Agent 都要换成新的。</p>
    </div>`;
  WB._copy['tok'] = tok;

  return `<div class="grid" style="grid-template-columns:1fr 1fr;align-items:start">
    <div>
      ${tokenCard}
      <div class="card" style="margin-top:18px">
        <div class="mini-h">接入信息</div>
        <div class="field"><label>MCP 端点（所有 Agent 都填这个）</label>
          <div class="row" style="gap:8px"><input value="${esc(ep)}" readonly style="flex:1"><button class="btn btn-ghost btn-sm" style="width:auto" onclick="WB.copyText('${ep}','端点')">复制</button></div>
        </div>
        <div class="field" style="margin-bottom:0"><label>完整配置片段（Token 已填好，直接粘进配置文件）</label>
          ${codeBox(WB.mcpConfig(), '完整配置')}
        </div>
      </div>
    </div>
    <div>
      <div class="card">
        <div class="mini-h">我的权限</div>
        <div class="row" style="gap:14px;margin-bottom:12px">${avHtml(me, 52)}
          <div><b style="font-size:16px">${esc(me.name)}</b> ${m.role === 'admin' ? '<span class="tag t-lime">负责人 admin</span>' : '<span class="tag t-blue">成员 member</span>'}
          <div class="muted" style="font-size:12.5px">${m.permCount} 项原子权限 · 可用工具 ${okTools.length}/${m.tools.length}</div></div>
        </div>
        <p class="muted" style="font-size:11.5px;line-height:1.8">Token 不单独配权限，它继承你账号的原子权限。管理员改了你的权限，你的 Agent 下一次调用就按新权限判定，不用换 Token。</p>
      </div>
      <div class="card" style="margin-top:18px">
        <div class="mini-h">我的可用能力（${okTools.length}/${m.tools.length}）</div>
        <div style="max-height:300px;overflow:auto">
          ${okTools.map(t => `<div class="row" style="gap:8px;padding:5px 0;font-size:12px"><span class="tag t-green" style="min-width:38px;justify-content:center">可用</span><b style="font-family:ui-monospace,Consolas,monospace;font-size:11.5px">${esc(t.name)}</b><span class="muted" style="font-size:11px">${esc(t.desc || '')}</span></div>`).join('')}
          ${noTools.length ? `<div class="muted" style="font-size:11.5px;margin:12px 0 6px">以下 ${noTools.length} 个工具需要额外权限，需要就找管理员开：</div>` : ''}
          ${noTools.map(t => `<div class="row" style="gap:8px;padding:4px 0;font-size:12px;opacity:.6"><span class="tag t-grey" style="min-width:38px;justify-content:center">不可用</span><b style="font-family:ui-monospace,Consolas,monospace;font-size:11.5px">${esc(t.name)}</b><span class="muted" style="font-size:11px">缺权限 ${esc(t.need)}</span></div>`).join('')}
        </div>
      </div>
    </div>
  </div>

  <div class="sec-title">在各家 Agent 里怎么接</div>
  <div class="grid" style="grid-template-columns:1fr 1fr;align-items:start">

    <div class="card">
      <div class="mini-h">千问办公</div>
      <p class="muted" style="font-size:12.5px;line-height:1.9"><b>方式一（最省事）</b>：新建一个对话，把下面整段发给它，它会自己装好：</p>
      ${codeBox(`帮我安装一个 MCP，配置信息如下：\n${qwJson}`, '千问办公配置')}
      <p class="muted" style="font-size:12.5px;line-height:1.9;margin-top:14px"><b>方式二（手动）</b>：左侧「扩展」→「连接器」→ 右上角「添加」→ 选「粘贴 JSON 配置」→ 把上面这段粘进去 → 导入。</p>
      <p class="muted" style="font-size:11.5px;margin-top:8px">装好的标志：「连接器 → 已安装」里出现 <code>project-workbench</code> 且开关已开。</p>
    </div>

    <div class="card">
      <div class="mini-h">WorkBuddy</div>
      <p class="muted" style="font-size:12.5px;line-height:1.9">左侧「<b>专家·技能·连接器</b>」→ 页面上方选「<b>连接器</b>」→ 右上角「<b>自定义连接器</b>」→ 弹出「MCP 服务管理」→ 点「<b>配置 MCP</b>」→ 把编辑区内容<b>整体替换</b>成下面这段 → 保存。</p>
      ${codeBox(wbJson, 'WorkBuddy 配置')}
      <p class="muted" style="font-size:11.5px;margin-top:8px">保存后回到 MCP 列表，确认 <code>project-workbench</code> 的开关是开的。</p>
    </div>

    <div class="card">
      <div class="mini-h">豆包工作</div>
      <p class="muted" style="font-size:12.5px;line-height:1.9"><b>方式一</b>：新建对话，把下面整段发给它，它会自己装好：</p>
      ${codeBox(`帮我安装一个 MCP，配置信息如下：\n${dbJson}`, '豆包工作配置')}
      <p class="muted" style="font-size:12.5px;line-height:1.9;margin-top:14px"><b>方式二（手动）</b>：左侧「<b>技能 · 连接器 · 伙伴</b>」→ 右上角「<b>新建</b>」→「<b>新建自定义连接器</b>」，按下表填：</p>
      <div style="font-size:12px;line-height:2;color:var(--ink2)">
        <div>服务名称：<code>project-workbench</code></div>
        <div>传输类型：<code>HTTP</code></div>
        <div>服务器 URL：<code>${esc(ep)}</code></div>
        <div>自定义 Headers：<code>Authorization</code> = <code>Bearer ${esc(tok || '你的TOKEN')}</code></div>
      </div>
    </div>

    <div class="card">
      <div class="mini-h">Codex（命令行 / IDE）</div>
      <p class="muted" style="font-size:12.5px;line-height:1.9">改 <code>~/.codex/config.toml</code>（Windows 是 <code>C:\\Users\\你的用户名\\.codex\\config.toml</code>），加上：</p>
      ${codeBox(`[mcp_servers.project-workbench]\nurl = "${ep}"\nhttp_headers = { Authorization = "Bearer ${tok || '你的TOKEN'}" }`, 'Codex 配置')}
      <p class="muted" style="font-size:12.5px;line-height:1.9;margin-top:12px">或者用命令加（注意这条走环境变量，需要先把 Token 设进环境变量）：</p>
      ${codeBox(`codex mcp add project-workbench --url ${ep} \\\n  --bearer-token-env-var WB_MCP_TOKEN`, 'codex 命令')}
      <p class="muted" style="font-size:11.5px;margin-top:8px">装好后在 Codex 里输入 <code>/mcp</code> 查看连接状态。</p>
    </div>

    <div class="card">
      <div class="mini-h">DeepSeek Harness（DSH）</div>
      <p class="muted" style="font-size:12.5px;line-height:1.9">改 <code>~/.dsh/profiles/&lt;你的 profile&gt;/cordis.patch.yml</code>（常用 profile 是 <code>web</code> / <code>desktop</code>），加一段：</p>
      ${codeBox(`- insert:\n    - id: mcp-project-workbench\n      name: '@deepseek-ai/dsh-mcp-client'\n      config:\n        transport: streamable-http\n        serverName: project-workbench\n        url: ${ep}\n        headers:\n          Authorization: 'Bearer ${tok || '你的TOKEN'}'\n        toolCallTimeoutMs: 60000`, 'DSH 配置')}
      <p class="muted" style="font-size:11.5px;margin-top:8px">改完<b>重启 DSH</b>。工具名会带前缀，形如 <code>mcp__project-workbench__task.list</code>。</p>
    </div>

    <div class="card">
      <div class="mini-h">先自检：确认 Token 能用</div>
      <p class="muted" style="font-size:12.5px;line-height:1.9">上面任何一种接完，可以先用命令行确认 Token 本身没问题：</p>
      ${codeBox(`curl -s -X POST ${ep} \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer ${tok || '你的TOKEN'}" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`, 'curl 命令')}
      <p class="muted" style="font-size:11.5px;margin-top:8px">返回里能看到工具列表就说明通了；<b>401</b> 是 Token 不对或已停用，<b>403</b> 是权限不够（报错里会写明缺哪个权限）。</p>
      <p class="muted" style="font-size:11.5px;margin-top:10px">如果某个客户端的界面不支持自定义请求头，可以把 Token 直接放在地址上：<code>${esc(ep)}?token=你的TOKEN</code>，服务端同样认。</p>
    </div>
  </div>

  <div class="card" style="margin-top:18px">
    <div class="mini-h">几点说明</div>
    <ul class="muted" style="font-size:12.5px;line-height:2;padding-left:18px;margin:0">
      <li>这是 <b>HTTP（Streamable HTTP）</b> 类型的 MCP，不是本地 stdio —— <b>不需要装任何本地依赖或 Node 环境</b>，填地址和 Token 就行。</li>
      <li>Token 等同于你的账号，<b>不要外传</b>，不要贴进公开仓库或群聊。怀疑泄露就回本页重新生成。</li>
      <li>你的 Agent 通过 MCP 做的事，审计里都会记成你的名字（几点、调了哪个工具、改了哪条数据、改前改后是什么）。</li>
      <li>误操作可以回滚：管理员在「管理后台 → MCP 协同 → MCP 审计流」里找到那条记录点回滚，改前数据会自动还原。</li>
      <li>权限不够用就找管理员在本页对应的权限开关上加 —— 加完<b>即时生效，不用重配 Token</b>。</li>
    </ul>
  </div>`;
}

/* ================= 管理后台(admin) ================= */
async function viewAdmin() {
  return '<div class="skel" style="height:300px"></div>';
}
// 管理后台分区快捷跳转（后台内容很长，MCP 协同在成员账号下方，没有导航很难发现）
function adminNav() {
  const items = [['概览指标', '最近操作流']];
  if (can('account.manage')) items.push(['成员账号', '成员账号']);
  if (can('mcp.token.manage') || can('mcp.audit.view')) items.push(['MCP 协同', 'MCP 协同']);
  items.push(['数据管理', '数据管理']);
  if (items.length < 3) return '';
  return `<div class="row wrap" style="gap:8px;margin-bottom:16px;align-items:center">
    <span class="muted" style="font-size:12px">快速跳到</span>
    ${items.map(([t, l]) => `<button class="btn btn-ghost btn-sm" style="width:auto" onclick="WB.jumpTo('${l}')">${t}</button>`).join('')}
  </div>`;
}
WB.jumpTo = label => {
  const h = Array.from(document.querySelectorAll('#view .sec-title')).find(e => (e.innerText || '').includes(label));
  if (h) h.scrollIntoView({ behavior: 'smooth', block: 'start' });
  else toast('没找到「' + label + '」区块', 'err');
};

// 审批队列：低排位要覆盖高排位写的改动会停在这里，等负责人裁决。
WB.loadApprovals = async () => {
  const box = $('#approval-box'); if (!box) return;
  let list = [];
  try { list = (await api('/api/approvals')) || []; } catch (e) { return; }
  const pending = list.filter(a => a.status === 'pending');
  if (!pending.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="card" style="border-color:var(--orange);margin-bottom:16px">
    <div class="row" style="justify-content:space-between;margin-bottom:12px"><div class="mini-h" style="margin:0">待审批 ${pending.length} 条</div><span class="muted" style="font-size:11.5px">优先级低的要覆盖优先级高的内容，等你裁决</span></div>
    ${pending.map(a => {
      let patch = {}; try { patch = JSON.parse(a.proposed_data || '{}'); } catch (e) { }
      return `<div style="padding:12px 0;border-top:1px solid var(--line)">
        <div class="row wrap" style="gap:8px;margin-bottom:8px">
          <span class="tag t-grey">${esc(a.entity_table)}</span>
          <b style="font-size:12.5px">${esc(a.requester_name || '')}</b>
          <span class="muted" style="font-size:11.5px">想改 ${esc(String(a.fields || '').replace(/["\[\]]/g, ''))}，被 ${esc(a.blocked_by || '')} 挡下</span>
        </div>
        <div style="font-size:12px;color:var(--ink2);word-break:break-all">${esc(JSON.stringify(patch))}</div>
        <div class="row" style="gap:8px;margin-top:10px">
          <button class="btn btn-primary btn-sm" style="width:auto" onclick="WB.decideApproval('${a.id}','approve')">通过并生效</button>
          <button class="btn btn-ghost btn-sm" style="width:auto" onclick="WB.decideApproval('${a.id}','reject')">驳回</button>
        </div>
      </div>`;
    }).join('')}
  </div>`;
};
WB.decideApproval = async (id, act) => {
  if (!confirm(act === 'approve' ? '通过后这次改动立即落库并留一版。继续？' : '驳回后这次改动不生效。继续？')) return;
  try {
    await api('/api/approvals/' + id + '/' + act, { method: 'POST', body: { note: '' } });
    toast(act === 'approve' ? '已通过，改动生效' : '已驳回', 'ok');
    WB.loadApprovals(); WB.loadTable(); track('审批', act);
  } catch (e) { toast(e.message, 'err'); }
};

WB.loadAdmin = async function () {
  let stats = { heat: [], daily: [], recent: [], totalEvents: 0, activeUsers: 0, coveredFeatures: 0, activeDays: 0 };
  try { stats = await api('/api/admin/stats'); } catch (e) { if (e.status === 403) { $('#view').innerHTML = '<div class="card">需要部门负责人权限</div>'; return; } }
  const hmax = Math.max(1, ...(stats.heat || []).map(h => h.count));
  const dmax = Math.max(1, ...(stats.daily || []).map(d => d.count));
  $('#view').innerHTML = `
  ${adminNav()}
  <div class="grid" style="grid-template-columns:repeat(4,1fr);margin-bottom:20px">
    ${[['埋点总数', stats.totalEvents], ['操作过的成员', stats.activeUsers], ['覆盖功能', stats.coveredFeatures], ['近14天活跃天数', stats.activeDays]].map(([k, v]) => `<div class="card" style="padding:18px"><div class="muted" style="font-size:12px">${k}</div><b class="num" style="font-size:26px;color:var(--lime)">${v || 0}</b></div>`).join('')}
  </div>
  <div class="grid" style="grid-template-columns:1fr 1fr">
    <div class="card"><div class="mini-h">功能热度排行</div>${(stats.heat || []).slice(0, 10).map(h => `<div style="margin-bottom:10px"><div class="row" style="justify-content:space-between;font-size:12.5px;margin-bottom:5px"><span>${esc(h.event)}</span><b class="num">${h.count}</b></div><div class="bar"><i style="width:${(h.count / hmax) * 100}%"></i></div></div>`).join('') || '<div class="muted">暂无埋点数据，操作后积累</div>'}</div>
    <div class="card"><div class="mini-h">每日操作量（近 14 天）</div><div class="row" style="align-items:flex-end;gap:6px;height:150px">${(stats.daily || []).map(d => `<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:6px;height:100%;justify-content:flex-end"><div style="width:100%;border-radius:6px 6px 3px 3px;height:${Math.max(2, (d.count / dmax) * 100)}%;background:var(--blue)"></div><span class="muted" style="font-size:9px">${esc(d.day)}</span></div>`).join('')}</div></div>
  </div>
  <div class="sec-title">最近操作流</div>
  <div class="card">${(stats.recent || []).slice(0, 15).map(r => `<div class="row" style="gap:11px;padding:9px 0;border-bottom:1px solid rgba(42,42,50,.4)">${avHtml(r, 28)}<div style="flex:1"><b style="font-size:13px">${esc(r.name)}</b> <span class="tag t-lime" style="margin:0 4px">${esc(r.event)}</span><span class="muted" style="font-size:12px">${esc(r.detail || '')}</span></div><span class="muted" style="font-size:11px">${esc((r.created_at || '').replace('T', ' ').slice(5, 16))}</span></div>`).join('') || '<div class="muted">暂无操作</div>'}</div>
  ${can('account.manage') ? `<div class="sec-title">成员账号 <span class="tag t-grey">管理员添加 · 原子授权 · 仅钉钉登录</span></div><div id="users-box"><div class="muted">加载中…</div></div>` : ''}
  ${(can('mcp.token.manage') || can('mcp.audit.view')) ? `<div class="sec-title">MCP 协同</div>${mcpSection()}` : ''}
  <div class="sec-title">数据管理</div>${dataBrowser()}`;
  fixAv($('#view'));
  if (can('account.manage')) WB.loadUsers();
  if (can('mcp.audit.view')) WB.loadMcpAudit();
  WB.loadTable();
};
function mcpSection() {
  const showTok = can('mcp.token.manage'), showAud = can('mcp.audit.view');
  const toks = (WB.data.mcpTokens || []).map(t => `<tr><td><b>${esc(t.name)}</b></td><td><span class="tag ${t.role === 'admin' ? 't-lime' : 't-blue'}">${t.role}</span></td><td>${t.owner_id ? `<div class="row" style="gap:8px">${avHtml(memberById(t.owner_id), 26)}<span style="font-size:12px">${esc(t.owner_name || t.owner_id)}</span></div>` : '<span class="muted" style="font-size:12px">—</span>'}<span class="tag t-grey" style="margin-top:4px">${(t.scopes && t.scopes.length) ? t.scopes.length + ' 项工具范围' : '全部工具'}</span></td><td>${t.active ? '<span class="tag t-green">启用</span>' : '<span class="tag t-grey">停用</span>'}</td><td class="muted">${esc((t.last_used_at || '从未调用').toString().replace('T', ' ').slice(0, 16))}</td><td>${showTok ? `<div class="row" style="gap:6px"><button class="btn btn-ghost btn-sm" onclick="WB.editToken('${t.id}')">编辑</button><button class="btn btn-ghost btn-sm" onclick="WB.toggleToken('${t.id}',${!t.active})">${t.active ? '停用' : '启用'}</button></div>` : ''}</td></tr>`).join('');
  const tokCard = showTok ? `<div class="card"><div class="row" style="justify-content:space-between;margin-bottom:12px"><div class="mini-h" style="margin:0">MCP Token 管理</div><button class="btn btn-primary btn-sm" onclick="WB.newToken()">+ 创建</button></div>
      <table class="tbl"><thead><tr><th>名称</th><th>角色</th><th>绑定账号 / 范围</th><th>状态</th><th>最近调用</th><th>操作</th></tr></thead><tbody>${toks || '<tr><td colspan="6" class="muted">暂无 token</td></tr>'}</tbody></table>
      <p class="muted" style="font-size:11.5px;margin-top:10px">Token 可<b>绑定到某账号</b>（继承其原子权限）并<b>限定工具范围</b>；明文仅创建时返回一次，库中存 scrypt hash。调用：<code>Authorization: Bearer &lt;TOKEN&gt;</code> → <code>POST /mcp</code></p></div>` : '';
  const audCard = showAud ? `<div class="card"><div class="mini-h">MCP 审计流</div>
      <div class="row wrap" style="gap:8px;margin-bottom:12px">
        <input id="mf-tool" placeholder="工具名" style="max-width:130px" onchange="WB.mcpFilter.tool=this.value;WB.loadMcpAudit()">
        <input id="mf-tt" placeholder="目标表" style="max-width:130px" onchange="WB.mcpFilter.target_table=this.value;WB.loadMcpAudit()">
        <input id="mf-actor" placeholder="调用者" style="max-width:120px" onchange="WB.mcpFilter.actor=this.value;WB.loadMcpAudit()">
      </div><div id="mcp-audit" style="max-height:660px;overflow:auto"><div class="muted">加载中…</div></div></div>` : '';
  return `<div class="grid" style="grid-template-columns:${showTok && showAud ? '1fr 1.4fr' : '1fr'}">${tokCard}${audCard}</div>`;
}
WB.loadMcpAudit = async () => {
  const box = $('#mcp-audit'); if (!box) return;
  const f = WB.mcpFilter; const qs = new URLSearchParams(); if (f.tool) qs.set('tool', f.tool); if (f.target_table) qs.set('target_table', f.target_table); if (f.actor) qs.set('actor', f.actor);
  let rows = [];
  try { rows = await api('/api/mcp/audit?' + qs.toString()); } catch (e) { box.innerHTML = '<div class="muted">' + esc(e.message) + '</div>'; return; }
  WB.auditRows = rows;
  const toolbar = `<div class="row" style="gap:10px;margin-bottom:10px">${can('mcp.rollback') ? `<label class="row" style="gap:6px;font-size:12px;color:var(--ink2)"><input type="checkbox" class="audit-cb" style="width:auto" onchange="WB.auditSelAll(this.checked)"> 全选</label><div class="spacer"></div><button class="btn btn-danger btn-sm" onclick="WB.batchRollback()">批量回滚所选（预览）</button>` : '<span class="muted" style="font-size:12px">只读审计（无回滚权限）</span>'}</div>`;
  box.innerHTML = rows.length ? toolbar + rows.map((a, i) => {
    const canRb = a.status === 'success' && can('mcp.rollback');
    // 审计表里存的是姓名（不是 id），所以按姓名回查花名册拿头像
    const actorM = (WB.data.members || []).find(m => m.name === a.actor || m.id === a.actor) || { name: a.actor, img: 1 };
    return `<div class="card" style="background:var(--card2);padding:12px;margin-bottom:9px">
    <div class="row" style="justify-content:space-between"><div class="row wrap" style="gap:7px">${canRb ? `<input type="checkbox" class="audit-cb" data-aid="${a.id}" style="width:auto">` : ''}<span class="tag t-lime">${esc(a.tool)}</span><span class="tag t-grey">${esc(a.method)}</span>${statusTag(a.status === 'success' ? '已对齐' : a.status === 'rolled_back' ? '逾期' : '潜在').replace(/>[^<]*</, '>' + esc(a.status) + '<')}</div><span class="muted" style="font-size:11px">#${a.id}</span></div>
    <div class="row" style="gap:8px;margin:7px 0">${avHtml(actorM, 22)}<span class="muted" style="font-size:12px">${esc(a.actor)} (${esc(a.actor_role)}) → ${esc(a.target_table)}/${esc(a.target_id || '')} · ${esc((a.created_at || '').replace('T', ' ').slice(0, 19))}</span></div>
    <div class="row" style="gap:8px"><button class="btn btn-ghost btn-sm" onclick="WB.diffIdx(${i})">查看 diff</button>${canRb ? `<button class="btn btn-danger btn-sm" onclick="WB.rollbackPreview(${i})">回滚（预览）</button>` : ''}${a.rollback_of ? `<span class="tag t-blue">回滚自 #${a.rollback_of}</span>` : ''}</div></div>`;
  }).join('')
    : '<div class="muted">暂无审计记录（MCP 写操作后自动生成）</div>';
};
WB.auditSelAll = checked => { $$('.audit-cb[data-aid]').forEach(c => { c.checked = checked; }); };
WB.rollbackAction = a => {
  const b = a.before_data ? JSON.parse(a.before_data) : null;
  const af = a.after_data ? JSON.parse(a.after_data) : null;
  if (Array.isArray(b) || Array.isArray(af)) {
    if (b === null && Array.isArray(af)) return { act: '删除', n: af.length, desc: '批量新增 → 回滚将删除这 ' + af.length + ' 条记录' };
    if (Array.isArray(b) && af === null) return { act: '恢复', n: b.length, desc: '批量删除 → 回滚将恢复这 ' + b.length + ' 条记录' };
    if (Array.isArray(b)) return { act: '还原', n: b.length, desc: '批量修改 → 回滚将把这 ' + b.length + ' 条还原为变更前' };
  }
  if (b === null) return { act: '删除', n: 1, desc: '新增操作 → 回滚将删除该记录' };
  return { act: '还原', n: 1, desc: '回滚将该记录还原为变更前状态' };
};
WB.rollbackPreview = i => {
  const a = (WB.auditRows || [])[i]; if (!a) return;
  const ra = WB.rollbackAction(a);
  modal('回滚预览 · 审计 #' + a.id,
    `<div class="card" style="background:var(--card2);padding:14px;margin-bottom:14px"><div class="row wrap" style="gap:8px"><span class="tag t-orange">${ra.act}</span><b>${esc(a.tool)}</b><span class="tag t-grey">${esc(a.method)}</span><span class="muted" style="font-size:12px">${esc(a.target_table)} · 影响 ${ra.n} 条</span></div><p style="margin-top:10px;font-size:13px;color:var(--ink2)">${esc(ra.desc)}。</p></div>${WB.diffHtml(a.before_data, a.after_data)}`,
    `<button class="btn btn-ghost" onclick="WB.closeModal()">取消</button><button class="btn btn-danger" onclick="WB.closeModal();WB.rollback(${a.id})">确认回滚</button>`, true);
};
WB.batchRollback = () => {
  const ids = $$('.audit-cb[data-aid]').filter(c => c.checked).map(c => c.dataset.aid);
  if (!ids.length) return toast('请先勾选要回滚的审计记录', 'err');
  WB._rbIds = ids;
  const items = ids.map(id => (WB.auditRows || []).find(a => String(a.id) === String(id))).filter(Boolean);
  const list = items.map(a => { const ra = WB.rollbackAction(a); return `<div class="row wrap" style="gap:8px;padding:9px 0;border-bottom:1px solid rgba(42,42,50,.5);font-size:13px"><span class="tag t-orange">${ra.act}</span><b>#${a.id}</b> ${esc(a.tool)} <span class="muted">${esc(a.target_table)} · ${ra.n} 条 · ${esc(a.method)}</span></div>`; }).join('');
  modal('批量回滚预览（' + items.length + ' 条）', `<p class="muted" style="font-size:12.5px;margin-bottom:12px">将按顺序回滚以下写操作，请确认影响范围后执行：</p>${list}`, `<button class="btn btn-ghost" onclick="WB.closeModal()">取消</button><button class="btn btn-danger" onclick="WB.doBatchRollback()">确认批量回滚</button>`, true);
};
WB.doBatchRollback = async () => {
  const ids = WB._rbIds || []; closeModal(); let okc = 0;
  for (const id of ids) { try { await api('/api/mcp/rollback/' + id, { method: 'POST' }); okc++; } catch (e) { toast('回滚 #' + id + ' 失败：' + (e.status === 403 ? NEED_LEAD : e.message), 'err'); } }
  track('MCP回滚', '批量 ' + okc + '/' + ids.length);
  toast('批量回滚完成：' + okc + '/' + ids.length, 'ok');
  await refresh(); WB.loadAdmin();
};
WB.diffIdx = i => { const a = (WB.auditRows || [])[i]; if (a) WB.diff(a.before_data, a.after_data); };
WB.diffHtml = (before, after) => {
  const b = before ? JSON.parse(before) : null, a = after ? JSON.parse(after) : null;
  const single = (x, y) => {
    const keys = Array.from(new Set(Object.keys(x || {}).concat(Object.keys(y || {}))));
    return `<table class="tbl"><thead><tr><th>字段</th><th>变更前</th><th>变更后</th></tr></thead><tbody>${keys.map(k => { const bv = x ? x[k] : undefined, av = y ? y[k] : undefined; const ch = JSON.stringify(bv) !== JSON.stringify(av); return `<tr style="${ch ? 'background:rgba(203,247,78,.06)' : ''}"><td class="muted">${esc(k)}</td><td style="color:${ch ? 'var(--red)' : 'var(--ink3)'}">${esc(JSON.stringify(bv === undefined ? null : bv))}</td><td style="color:${ch ? 'var(--green)' : 'var(--ink3)'}">${esc(JSON.stringify(av === undefined ? null : av))}</td></tr>`; }).join('') || '<tr><td colspan="3" class="muted">无字段</td></tr>'}</tbody></table>`;
  };
  if (Array.isArray(b) || Array.isArray(a)) {
    const ba = Array.isArray(b) ? b : [], aa = Array.isArray(a) ? a : [];
    const n = Math.max(ba.length, aa.length); let out = '';
    for (let i = 0; i < n; i++) {
      const rec = ba[i] || aa[i] || {};
      out += `<div class="mini-h" style="margin:16px 0 6px">记录 ${i + 1} · ${esc(rec.id || '')}${(rec.name || rec.title) ? ' · ' + esc(rec.name || rec.title) : ''}</div>` + single(ba[i], aa[i]);
    }
    return out || '<div class="muted">无数据</div>';
  }
  return single(b, a);
};
WB.diff = (before, after) => modal('变更 diff', WB.diffHtml(before, after), '', true);
WB.rollback = async id => {
  if (!can('mcp.rollback')) return toast(NEED_LEAD, 'err');
  try { await api('/api/mcp/rollback/' + id, { method: 'POST' }); track('MCP回滚', 'audit#' + id); toast('回滚成功', 'ok'); await refresh(); WB.loadAdmin(); }
  catch (e) { toast(e.status === 403 ? NEED_LEAD : e.message, 'err'); }
};
// 某个人能用的 MCP 工具 = 角色是管理员 → 全通；否则看该账号原子权限是否覆盖该工具所需权限
WB.toolAvail = (need, role, perms) => role === 'admin' || !need || (perms || []).includes(need);

// 工具范围选择区：按「当前选中绑定账号」的实际权限，逐个工具标出可用/不可用
WB.scopeBoxHtml = () => {
  const ownerSel = $('#cf-owner_id'), roleSel = $('#cf-role');
  const ownerId = ownerSel ? ownerSel.value : '';
  const tokRole = roleSel ? roleSel.value : 'member';
  const mem = (WB.data.members || []).find(x => x.id === ownerId);
  const tools = (WB.data.mcp || {}).tools || [];
  const dflt = (WB.data.mcp || {}).defaultMemberPerms || [];
  const effRole = mem ? mem.role : tokRole;
  const effPerms = mem ? (mem.perms || []) : (tokRole === 'admin' ? [] : dflt);
  const checked = $$('.scope-cb').filter(c => c.checked).map(c => c.value);
  const avail = t => WB.toolAvail(t.need, effRole, effPerms);
  const usable = tools.filter(avail).length;

  const who = mem
    ? `绑定账号「${esc(mem.name)}（${esc(mem.title || mem.role)}）」当前可用 <b style="color:var(--lime)">${usable}</b> / ${tools.length} 个工具`
    : (tokRole === 'admin'
      ? `未绑定账号，角色为管理员 → <b style="color:var(--lime)">全部 ${tools.length} 个工具</b>`
      : `未绑定账号，按普通成员默认权限 → 可用 <b style="color:var(--lime)">${usable}</b> / ${tools.length} 个工具`);

  const groups = {};
  tools.forEach(t => { const g = t.name.split('.')[0]; (groups[g] = groups[g] || []).push(t); });

  return `<div class="row wrap" style="justify-content:space-between;gap:8px;margin-bottom:8px;font-size:12px">
      <span>${who}</span>
      <span class="muted" style="font-size:11.5px">一个都不勾 = <b>不限制</b>（该账号能用的都能用）</span>
    </div>
    <div style="max-height:260px;overflow:auto;border:1px solid var(--line);border-radius:12px;padding:10px">
      ${Object.keys(groups).map(g => `<div style="margin-bottom:10px"><div class="muted" style="font-size:11.5px;margin-bottom:5px">${g}.*</div><div class="row wrap" style="gap:6px">${groups[g].map(t => {
        const ok = avail(t);
        const on = ok && checked.includes(t.name);
        return `<label class="tag ${ok ? 't-grey' : 't-red'}" title="${ok ? '该账号可用' : '该账号缺权限：' + t.need}" style="display:inline-flex;align-items:center;gap:5px;padding:4px 8px;font-size:11.5px;cursor:${ok ? 'pointer' : 'not-allowed'}${ok ? '' : ';opacity:.45'}"><input type="checkbox" class="scope-cb" value="${t.name}" style="width:auto"${on ? ' checked' : ''}${ok ? '' : ' disabled'}>${t.name.split('.').slice(1).join('.')}${ok ? '' : ' ✕ 缺 ' + t.need}</label>`;
      }).join('')}</div></div>`).join('')}
    </div>`;
};
WB.mcpScopeRefresh = () => { const b = $('#scope-box'); if (b) b.innerHTML = WB.scopeBoxHtml(); };

// 创建 / 编辑 MCP Token 共用同一套表单（编辑时预填当前值，明文不变）
WB.tokenForm = t => {
  const cur = t || {};
  const members = WB.data.members || [];
  const ownerOpts = ['<option value="">不绑定（按角色默认权限）</option>']
    .concat(members.map(u => `<option value="${u.id}"${cur.owner_id === u.id ? ' selected' : ''}>${esc(u.name)}（${esc(u.title || u.role)}）</option>`)).join('');
  const body = `<div class="field"><label>Token 名称</label><input id="cf-name" value="${esc(cur.name || '协同 Token')}"></div>
    <div class="field"><label>角色</label><select id="cf-role" onchange="WB.mcpScopeRefresh()">${['member', 'admin'].map(v => `<option value="${v}"${(cur.role === 'admin' ? 'admin' : 'member') === v ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
    <div class="field"><label>绑定账号（继承该账号的原子权限）</label><select id="cf-owner_id" onchange="WB.mcpScopeRefresh()">${ownerOpts}</select>
      <p class="muted" style="font-size:11.5px;margin-top:6px">不绑定时按角色默认权限。绑定后，<b>该账号能用的工具就是这把 Token 能用的上限</b> —— 下面标红的工具这个人本身就没有权限。</p></div>
    <div class="field" style="margin-bottom:0"><label>工具范围（可选，用来进一步收窄）</label><div id="scope-box">${WB.scopeBoxHtml()}</div></div>
    ${cur.id ? `${cur.token ? `<div class="field"><label>当前 Token</label><div class="row" style="gap:8px"><input value="${esc(cur.token)}" readonly style="flex:1;word-break:break-all;font-family:ui-monospace,Consolas,monospace;color:var(--lime)"><button class="btn btn-ghost btn-sm" style="width:auto" onclick="WB.copyText('${cur.token}','Token')">复制</button></div><p class="muted" style="font-size:11.5px;margin-top:6px">这把随时能看能复制。旧 Token 是在能取回明文之前生成的，看不到明文，重新生成一把就有了。</p></div>` : ''}
    <p class="muted" style="font-size:11.5px;margin-top:12px">保存后即时生效，下一次调用就按新权限判定；Token 明文不会变，调用方不用改配置。</p>` : ''}`;
  modal(cur.id ? '编辑 MCP Token：' + cur.name : '创建 MCP Token', body,
    `<button class="btn btn-ghost" onclick="WB.closeModal()">取消</button><button class="btn btn-primary" style="width:auto" onclick="WB.saveToken('${cur.id || ''}')">${cur.id ? '保存' : '创建'}</button>`, true);
  // 关键：表单刚插进 DOM 之前，scopeBoxHtml() 读不到 #cf-owner_id 的值，
  // 会一律按「未绑定」算。所以插入后必须按实际选中的绑定账号重算一次，
  // 否则编辑已有 Token 时看不到这个人真正能用的工具（这就是之前的缺陷）。
  WB.mcpScopeRefresh();
};
WB.newToken = () => WB.tokenForm(null);
WB.editToken = id => {
  const t = (WB.data.mcpTokens || []).find(x => x.id === id);
  if (!t) return toast('Token 不存在，请刷新后重试', 'err');
  WB.tokenForm(t);
};
WB.saveToken = async id => {
  const b = readForm(['name', 'role', 'owner_id']);
  b.scopes = $$('.scope-cb').filter(c => c.checked).map(c => c.value);   // 空数组 = 不限范围
  if (id) {
    try { await api('/api/mcp/tokens/' + id, { method: 'PATCH', body: b }); closeModal(); toast('已保存，即时生效', 'ok'); await refresh(); WB.loadAdmin(); }
    catch (e) { toast(e.message, 'err'); }
    return;
  }
  if (!b.scopes.length) delete b.scopes;
  if (!b.owner_id) delete b.owner_id;
  try { const r = await api('/api/mcp/tokens', { method: 'POST', body: b }); closeModal();
    modal('Token 已创建（仅此一次可见）', `<div class="card" style="background:var(--card2);word-break:break-all;font-family:monospace;font-size:13px;color:var(--lime)">${esc(r.token)}</div><p class="muted" style="font-size:12px;margin-top:12px">请立即复制保存，关闭后无法再次查看。该 Token 的有效权限 = 绑定账号的原子权限 ∩ 工具范围。</p>`, `<button class="btn btn-primary" style="width:auto" onclick="WB.closeModal();WB.refreshThen(WB.loadAdmin)">我已保存</button>`);
    await refresh();
  } catch (e) { toast(e.message, 'err'); }
};
WB.createToken = () => WB.saveToken('');
WB.toggleToken = async (id, active) => { try { await api('/api/mcp/tokens/' + id, { method: 'PATCH', body: { active } }); toast(active ? '已启用' : '已停用', 'ok'); await refresh(); WB.loadAdmin(); } catch (e) { toast(e.message, 'err'); } };
WB.refreshThen = fn => { if (fn) fn(); };

function dataBrowser() {
  const tabs = ['wb_approvals', 'wb_users', 'wb_clients', 'wb_settlements', 'wb_projects', 'wb_tasks', 'wb_events', 'wb_messages', 'wb_tracking', 'wb_mcp_tokens', 'wb_mcp_audit', 'wb_versions'];
  return `<div id="approval-box"></div><div class="card"><div class="row wrap" style="gap:6px;margin-bottom:16px">${tabs.map(t => `<button class="btn btn-sm ${WB.adminTab === t ? 'btn-primary' : 'btn-ghost'}" style="${WB.adminTab === t ? 'width:auto' : ''}" onclick="WB.adminTab='${t}';WB.loadTable()">${t}</button>`).join('')}<div class="spacer"></div>${can('data.export') ? '<button class="btn btn-ghost btn-sm" onclick="WB.exportTable()">导出 CSV</button>' : ''}</div><div id="tbl-box"><div class="muted">加载中…</div></div></div>`;
}
WB.loadTable = async () => {
  const box = $('#tbl-box'); if (!box) return; box.innerHTML = '<div class="muted">加载中…</div>';
  try {
    const r = await api('/api/admin/table/' + WB.adminTab); WB.curRows = r.rows; WB.loadApprovals();
    if (!r.rows.length) { box.innerHTML = '<div class="muted">该表暂无数据</div>'; return; }
    const cols = Object.keys(r.rows[0]);
    box.innerHTML = `<div style="overflow-x:auto"><table class="tbl"><thead><tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${r.rows.slice(0, 100).map(row => `<tr>${cols.map(c => `<td style="max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(typeof row[c] === 'object' ? JSON.stringify(row[c]) : row[c])}</td>`).join('')}</tr>`).join('')}</tbody></table></div><div class="muted" style="font-size:11.5px;margin-top:8px">共 ${r.rows.length} 行${r.rows.length > 100 ? '（仅显示前 100）' : ''}</div>`;
  } catch (e) { box.innerHTML = '<div class="muted">' + esc(e.message) + '</div>'; }
};
WB.exportTable = () => {
  const rows = WB.curRows || []; if (!rows.length) return toast('无可导出数据', 'err');
  const cols = Object.keys(rows[0]);
  const csv = [cols.join(',')].concat(rows.map(r => cols.map(c => `"${String(typeof r[c] === 'object' ? JSON.stringify(r[c]) : (r[c] == null ? '' : r[c])).replace(/"/g, '""')}"`).join(','))).join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' })); a.download = WB.adminTab + '.csv'; a.click();
  track('导出', WB.adminTab);
};

/* ---------- 成员账号管理（admin；登录仅钉钉 OAuth）---------- */
WB.loadUsers = async () => {
  const box = $('#users-box'); if (!box) return;
  let users = [];
  try { users = await api('/api/users'); } catch (e) { box.innerHTML = '<div class="card muted">' + esc(e.message) + '</div>'; return; }
  WB.usersCache = users;
  box.innerHTML = `<div class="card" style="padding:6px">
    <div class="row" style="justify-content:space-between;padding:10px 12px"><span class="muted" style="font-size:12px">共 ${users.length} 个账号 · 成员用钉钉扫码登录后在此绑定</span><button class="btn btn-primary btn-sm" onclick="WB.userForm()">+ 添加账号</button></div>
    <div style="overflow-x:auto"><table class="tbl"><thead><tr><th>成员</th><th>账号</th><th>岗位</th><th>角色</th><th>原子权限</th><th>钉钉绑定</th><th style="text-align:right">操作</th></tr></thead><tbody>
    ${users.map(u => `<tr>
      <td><div class="row" style="gap:8px">${avHtml(u, 28)}<b>${esc(u.name)}</b></div></td>
      <td class="muted">${esc(u.account)}</td>
      <td class="muted">${esc(u.title || '')}</td>
      <td>${u.role === 'admin' ? '<span class="tag t-lime">负责人</span>' : '<span class="tag t-blue">成员</span>'}</td>
      <td>${u.role === 'admin' ? '<span class="tag t-lime">全部</span>' : `<span class="tag t-grey">${(u.perms && u.perms.length) ? u.perms.length + ' 项' : '默认'}</span>`}</td>
      <td>${u.bound ? '<span class="tag t-green">已绑定</span>' : '<span class="tag t-grey">未绑定</span>'}${u.dingtalk_name ? '<span class="muted" style="font-size:11px"> ' + esc(u.dingtalk_name) + '</span>' : ''}</td>
      <td><div class="row" style="gap:6px;justify-content:flex-end">
        <button class="btn btn-ghost btn-sm" onclick="WB.permForm('${u.id}')">权限</button>
        <button class="btn btn-ghost btn-sm" onclick="WB.userForm('${u.id}')">编辑</button>
        ${u.bound ? `<button class="btn btn-ghost btn-sm" onclick="WB.unbindUser('${u.id}')">解绑</button>` : ''}
        <button class="btn btn-ghost btn-sm" onclick="WB.toggleRole('${u.id}','${u.role === 'admin' ? 'member' : 'admin'}')">${u.role === 'admin' ? '降为成员' : '设为负责人'}</button>
        ${u.id === WB.me.id ? '' : `<button class="btn btn-danger btn-sm" onclick="WB.delUser('${u.id}')">删除</button>`}
      </div></td></tr>`).join('')}
    </tbody></table></div></div>`;
  fixAv(box);
};
WB.userForm = id => {
  const u = id ? (WB.usersCache || []).find(x => x.id === id) || {} : {};
  const body = `<div class="grid" style="grid-template-columns:1fr 1fr;gap:14px">
    ${fld('姓名 / 花名', 'name', u.name)}${fld('账号（花名拼音）', 'account', u.account)}
    ${fld('岗位', 'title', u.title)}${selFld('角色', 'role', ['member', 'admin'], u.role || 'member')}
    ${fld('头像编号（回退用）', 'img', u.img || '')}${fld('钉钉姓名（可选）', 'dingtalk_name', u.dingtalk_name)}
    ${fld('钉钉 userId（可选）', 'dingtalk_userid', u.dingtalk_userid)}${fld('钉钉工号（可选）', 'dingtalk_jobno', u.dingtalk_jobno)}
    <div style="grid-column:1 / -1">${fld('头像 URL（留空则用本人钉钉头像；钉钉头像也会在每次扫码登录时自动写入）', 'avatar_url', u.avatar_url || '')}</div></div>
    <p class="muted" style="font-size:12px;margin-top:10px">${id ? '登录仅通过钉钉 OAuth；如需换人绑定，请先「解绑」再让对方扫码。' : '添加后无密码，该成员用钉钉扫码登录、在绑定页选择此账号即可进入。'}</p>`;
  modal(id ? '编辑账号' : '添加账号', body, `<button class="btn btn-ghost" onclick="WB.closeModal()">取消</button><button class="btn btn-primary" style="width:auto" onclick="WB.saveUser('${id || ''}')">保存</button>`);
};
WB.saveUser = async id => {
  const b = readForm(['name', 'account', 'title', 'role', 'img', 'dingtalk_name', 'dingtalk_userid', 'dingtalk_jobno', 'avatar_url']);
  if (!b.name || !b.account) return toast('姓名和账号必填', 'err');
  if (b.img) b.img = Number(b.img); else delete b.img;
  try {
    if (id) await api('/api/users/' + id, { method: 'PATCH', body: b });
    else await api('/api/users', { method: 'POST', body: b });
    closeModal(); toast('已保存', 'ok'); WB.loadUsers();
  } catch (e) { toast(e.status === 403 ? NEED_LEAD : e.message, 'err'); }
};
WB.toggleRole = async (id, role) => { try { await api('/api/users/' + id, { method: 'PATCH', body: { role } }); toast('已更新角色', 'ok'); WB.loadUsers(); } catch (e) { toast(e.message, 'err'); } };
WB.unbindUser = async id => { if (!confirm('确认解绑该账号的钉钉身份？解绑后该成员需重新扫码绑定。')) return; try { await api('/api/users/' + id, { method: 'PATCH', body: { unbind: true } }); toast('已解绑', 'ok'); WB.loadUsers(); } catch (e) { toast(e.message, 'err'); } };
WB.delUser = async id => { if (!confirm('确认删除该账号？')) return; try { await api('/api/users/' + id, { method: 'DELETE' }); toast('已删除', 'ok'); WB.loadUsers(); } catch (e) { toast(e.status === 403 ? NEED_LEAD : e.message, 'err'); } };

/* ---------- 原子权限授权 ---------- */
const TOOL_NAMES = ['client.list', 'client.get', 'client.create', 'client.update', 'client.delete', 'client.batch_create', 'client.batch_update', 'client.batch_delete', 'settlement.list', 'settlement.create', 'settlement.update', 'settlement.delete', 'settlement.batch_create', 'project.list', 'project.get', 'project.create', 'project.update', 'project.delete', 'project.assign_client', 'project.batch_create', 'task.list', 'task.get', 'task.create', 'task.update', 'task.delete', 'task.move', 'task.toggle', 'task.batch_create', 'task.batch_update', 'task.batch_move', 'task.batch_toggle', 'task.batch_delete', 'data.import', 'mcp.audit.list', 'mcp.rollback'];
WB.permForm = async id => {
  const u = (WB.usersCache || []).find(x => x.id === id) || {};
  let cat; try { cat = await api('/api/perm-catalog'); } catch (e) { return toast(e.message, 'err'); }
  const cur = new Set(u.role === 'admin' ? cat.all : ((u.perms && u.perms.length) ? u.perms : cat.defaultMember));
  WB._permDraft = new Set(cur);
  const isAdminAcc = u.role === 'admin';
  const groups = cat.catalog.map(g => `<div style="margin-bottom:16px"><div class="mini-h">${esc(g.group)}</div><div class="row wrap" style="gap:8px">${g.perms.map(pp => `<label class="tag t-grey" style="cursor:pointer;display:inline-flex;align-items:center;gap:6px;padding:6px 10px;font-size:12.5px"><input type="checkbox" data-perm="${pp[0]}" ${cur.has(pp[0]) ? 'checked' : ''} onchange="WB.togglePerm('${pp[0]}',this.checked)" style="width:auto">${esc(pp[1])}</label>`).join('')}</div></div>`).join('');
  modal('原子权限授权 · ' + (u.name || ''),
    `<p class="muted" style="font-size:12.5px;margin-bottom:14px;line-height:1.7">${isAdminAcc ? '该账号为<b>负责人(admin)</b>，默认拥有全部权限，以下仅展示。' : '勾选即授予该账号的原子能力——<b>同时作用于网页操作与其绑定的 MCP Token</b>。未勾选的能力无论网页还是 MCP 调用都会被服务端 403 拦截。'}</p><div style="${isAdminAcc ? 'opacity:.55;pointer-events:none' : ''}">${groups}</div>`,
    `<button class="btn btn-ghost" onclick="WB.closeModal()">取消</button>${isAdminAcc ? '' : `<button class="btn btn-ghost" onclick="WB.permPreset('default')">恢复默认</button><button class="btn btn-primary" style="width:auto" onclick="WB.savePerms('${id}')">保存授权</button>`}`, true);
  WB._permCat = cat;
};
WB.togglePerm = (k, on) => { if (on) WB._permDraft.add(k); else WB._permDraft.delete(k); };
WB.permPreset = which => { const set = new Set(which === 'all' ? WB._permCat.all : WB._permCat.defaultMember); WB._permDraft = set; $$('#mask input[data-perm]').forEach(c => { c.checked = set.has(c.dataset.perm); }); };
WB.savePerms = async id => { try { await api('/api/users/' + id, { method: 'PATCH', body: { perms: Array.from(WB._permDraft) } }); closeModal(); toast('权限已更新（即时生效）', 'ok'); WB.loadUsers(); } catch (e) { toast(e.message, 'err'); } };

/* ================= 命令面板 / 通知 / 留言 / tour ================= */
function wireGlobal() {
  $('#open-cmdk').onclick = openCmdk;
  $('#open-notif').onclick = openNotif;
  $('#open-msg').onclick = openMsg;
  $('#open-tour').onclick = startTour;
  $('#tb-newproj').onclick = () => { if (can('project.create')) WB.projectForm(); else toast(NEED_LEAD, 'err'); };
  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmdk(); }
    if (e.key === 'Escape') { closeModal(); closeCmdk(); closeDrawer(); closeTour(); }
  });
}
function openCmdk() {
  WB.cmdItems = NAV.filter(n => (WB.data.allowed_views || []).includes(n.id)).map(n => ({ label: '前往 · ' + n.name, act: () => WB.go(n.id) }))
    .concat([{ label: '新建客户', act: () => WB.clientForm() }, { label: '新建任务', act: () => WB.taskForm() }, { label: '切换看板/清单', act: () => { WB.taskView = WB.taskView === 'list' ? 'board' : 'list'; WB.go('tasks'); } }]);
  if (can('project.create')) WB.cmdItems.push({ label: '新建项目', act: () => WB.projectForm() });
  if (can('admin')) WB.cmdItems.push({ label: '打开管理后台', act: () => WB.go('admin') });
  WB.cmdIdx = 0;
  const root = $('#cmdk-root');
  root.innerHTML = `<div class="mask" id="cmdmask"><div class="cmdk"><input id="cmd-in" placeholder="搜索页面或命令…"><div class="cmdk-list" id="cmd-list"></div></div></div>`;
  $('#cmdmask').addEventListener('click', e => { if (e.target.id === 'cmdmask') closeCmdk(); });
  const inp = $('#cmd-in'); inp.focus();
  const draw = () => {
    const q = inp.value.toLowerCase();
    const items = WB.cmdItems.filter(i => i.label.toLowerCase().includes(q));
    $('#cmd-list').innerHTML = items.map((it, i) => `<div class="cmdk-i ${i === WB.cmdIdx ? 'on' : ''}" data-i="${i}">${esc(it.label)}</div>`).join('') || '<div class="cmdk-i muted">无匹配命令</div>';
    $$('.cmdk-i', $('#cmd-list')).forEach(el => el.onclick = () => { const it = items[Number(el.dataset.i)]; if (it) { closeCmdk(); it.act(); } });
    inp.onkeydown = e => {
      if (e.key === 'ArrowDown') { WB.cmdIdx = Math.min(items.length - 1, WB.cmdIdx + 1); draw(); }
      else if (e.key === 'ArrowUp') { WB.cmdIdx = Math.max(0, WB.cmdIdx - 1); draw(); }
      else if (e.key === 'Enter') { const it = items[WB.cmdIdx]; if (it) { closeCmdk(); it.act(); } }
    };
  };
  inp.oninput = () => { WB.cmdIdx = 0; draw(); }; draw();
  track('搜索', 'open cmdk');
}
function closeCmdk() { const m = $('#cmdmask'); if (m) m.remove(); }
function openNotif() {
  const n = WB.data.notifications || [];
  modal('通知', n.map(x => `<div class="row" style="gap:11px;padding:12px 0;border-bottom:1px solid rgba(42,42,50,.5)"><span style="width:8px;height:8px;border-radius:50%;background:var(--${x.type === 'overdue' ? 'orange' : x.type === 'settle' ? 'red' : 'lime'})"></span><div style="flex:1"><div style="font-size:13px">${esc(x.text)}</div><div class="muted" style="font-size:11.5px">${esc(x.time)}</div></div></div>`).join('') || '<div class="muted">无通知</div>', '');
}
function openMsg() {
  const members = (WB.data.members || []).filter(m => m.id !== WB.me.id);
  WB.msgTarget = WB.msgTarget || (members[0] && members[0].id);
  const root = $('#drawer-root');
  root.innerHTML = `<div class="drawer"><div class="row" style="padding:16px 18px;border-bottom:1px solid var(--line)"><b>站内留言</b><div class="spacer"></div><button class="x" onclick="WB.closeDrawer()">✕</button></div>
    <div class="row" style="gap:8px;padding:12px 18px;overflow-x:auto;border-bottom:1px solid var(--line)">${members.map(m => `<div style="text-align:center;cursor:pointer;opacity:${WB.msgTarget === m.id ? 1 : .5}" onclick="WB.msgTarget='${m.id}';WB.openMsg()">${avHtml(m, 34)}<div style="font-size:10.5px;margin-top:3px">${esc(m.name)}</div></div>`).join('')}</div>
    <div class="msgs" id="msg-list"></div>
    <div class="row" style="padding:12px 16px;border-top:1px solid var(--line);gap:8px"><input id="msg-in" placeholder="输入留言…" onkeydown="if(event.key==='Enter')WB.sendMsg()"><button class="btn btn-primary btn-sm" style="width:auto" onclick="WB.sendMsg()">发送</button></div></div>`;
  root.querySelector('.drawer').addEventListener('click', e => { if (e.target.classList.contains('drawer')) closeDrawer(); });
  renderMsgs(); fixAv(root); track('打开留言面板', WB.msgTarget);
}
WB.openMsg = openMsg; WB.closeDrawer = () => { $('#drawer-root').innerHTML = ''; };
function renderMsgs() {
  const list = $('#msg-list'); if (!list) return;
  const msgs = (WB.data.messages || []).filter(m => m.user_id === WB.msgTarget);
  list.innerHTML = msgs.map(m => `<div class="msg ${m.from_me ? 'me' : 'them'}">${esc(m.text)}</div>`).join('') || '<div class="muted" style="text-align:center;margin:auto;font-size:12.5px">还没有留言，打个招呼吧</div>';
  list.scrollTop = list.scrollHeight;
}
WB.sendMsg = async () => {
  const inp = $('#msg-in'); const text = inp.value.trim(); if (!text) return; inp.value = '';
  (WB.data.messages = WB.data.messages || []).push({ id: 'tmp' + Date.now(), user_id: WB.msgTarget, from_me: true, text });
  renderMsgs();
  try { const r = await api('/api/messages', { method: 'POST', body: { user_id: WB.msgTarget, text } }); track('发送留言', text);
    if (r && r.reply) setTimeout(() => { WB.data.messages.push({ id: 'tmp2' + Date.now(), user_id: WB.msgTarget, from_me: false, text: r.reply }); renderMsgs(); }, 700);
  } catch (e) { toast(e.message, 'err'); }
};
const TOUR = [
  { sel: '[data-nav="overview"]', t: '总览', d: '团队近况、我的任务、成员负载与迷你月历都在这块屏幕。' },
  { sel: '[data-nav="clients"]', t: '客户', d: '管理客户资料与结算回款，member 可增改、admin 才能删。' },
  { sel: '[data-nav="tasks"]', t: '任务', d: '个人清单 + 项目看板，勾选完成与拖拽换道都会写库并埋点。' },
  { sel: '#open-cmdk', t: '命令面板', d: '按 ⌘K / Ctrl+K 快速跳转页面或执行命令。' },
  { sel: '#open-msg', t: '站内留言', d: '右侧抽屉按成员会话，发消息会自动收到回复语料。' },
  { sel: '[data-nav="admin"]', t: '管理后台', d: '（仅负责人可见）埋点分析、数据浏览器、MCP Token 与审计回滚。' },
];
function startTour() { WB.tourStep = 0; showTour(); }
function showTour() {
  closeTour();
  let step = TOUR[WB.tourStep];
  if (step.sel === '[data-nav="admin"]' && !can('admin')) { WB.tourStep++; step = TOUR[WB.tourStep]; }
  if (!step) return;
  const el = $(step.sel); if (!el) { WB.tourStep++; return showTour(); }
  $$('.tour-hl').forEach(x => x.classList.remove('tour-hl')); el.classList.add('tour-hl');
  const r = el.getBoundingClientRect();
  const box = document.createElement('div'); box.className = 'tour-box'; box.id = 'tourbox';
  const left = Math.min(window.innerWidth - 320, r.right + 16); const top = Math.max(16, r.top - 10);
  box.style.left = left + 'px'; box.style.top = top + 'px';
  box.innerHTML = `<div class="row" style="justify-content:space-between"><b>${esc(step.t)}</b><span class="muted" style="font-size:12px">${WB.tourStep + 1}/${TOUR.length}</span></div><p style="color:var(--ink2);font-size:13px;margin:10px 0 16px">${esc(step.d)}</p><div class="row" style="justify-content:flex-end;gap:8px"><button class="btn btn-ghost btn-sm" onclick="WB.closeTour()">跳过</button><button class="btn btn-primary btn-sm" style="width:auto" onclick="WB.tourNext()">${WB.tourStep === TOUR.length - 1 ? '完成' : '下一步'}</button></div>`;
  $('#tour-root').appendChild(box);
}
WB.tourNext = () => { WB.tourStep++; if (WB.tourStep >= TOUR.length) { closeTour(); track('完成指引', ''); } else showTour(); };
function closeTour() { $$('.tour-hl').forEach(x => x.classList.remove('tour-hl')); const b = $('#tourbox'); if (b) b.remove(); }
WB.closeTour = closeTour;

/* ---------- 刷新 ---------- */
async function refresh() {
  try { WB.data = await api('/api/bootstrap'); WB.demo = false; } catch (e) { WB.data = window.MOCK; WB.demo = true; }
  renderNav(); renderTopbar(); renderView();
  if (WB.view === 'admin') WB.loadAdmin();
}
WB.refresh = refresh;

// 视图为异步（admin）时的渲染调度
const _renderView = renderView;
renderView = function () {
  if (WB.view === 'admin') { $('#view').innerHTML = '<div class="skel" style="height:300px"></div>'; WB.loadAdmin(); return; }
  _renderView();
};
WB.rerender = renderView;

document.addEventListener('DOMContentLoaded', init);
})();
