# AGENT HANDOFF — 项目协同工作台 (Project Synergy Workbench)

> 面向「接手/封装/分发」的 Agent。本文件是系统的**单一事实来源**：环境、配置、依赖、数据结构、鉴权、权限模型、MCP 协议、API、部署、种子、测试、安全与已知限制全在此。人看的简版见 `docs/使用说明.html`。

---

## 0. 一句话概述
内部多人「项目协同工作台」：**钉钉 OAuth 免登**（无密码/无注册）+ **原子化权限**（按账号授权）+ **真实数据库读写**（Supabase/PostgREST）+ **MCP 协同层**（35 个工具，含审计与回滚）。后端零 npm 依赖（Node 内置模块），前端单页无 CDN 框架。

---

## 1. 技术栈与运行时
- **运行时**：Node.js **>= 18**（依赖全局 `fetch`、`crypto`、`crypto.randomUUID`）。开发/验证用 v24。
- **依赖**：**零 npm 依赖**。`package.json` 无 dependencies，无需 `npm install`。
- **入口**：`server.js`（原生 `http` 服务器）。监听 `PORT`（默认 8081）、`HOST`（默认 0.0.0.0）。
- **前端**：`public/index.html`（外壳 + 全部 CSS）、`public/app.js`（全部逻辑，挂载全局 `window.WB`）、`public/mock.js`（bootstrap 失败时的本地兜底数据）。
- **数据层**：Supabase（PostgREST）。服务端用 `SUPABASE_URL` + `SUPABASE_ANON_KEY` 直连 `/rest/v1/<table>`。
- **静态托管**：`server.js` 只服务 `public/` 下文件；`/` 与 `/login` → `index.html`；未匹配的非 `/api`、非 `/auth`、非 `/mcp` 路径 → 302 `/login`。**`server.js` 自身不在 `public/`，不会被下载。**

---

## 2. 目录结构
```
project-workbench/
├─ server.js              # 后端：HTTP 路由 + 鉴权 + 权限 + MCP JSON-RPC + Supabase REST
├─ package.json           # 仅 start 脚本，无依赖
├─ .env.example           # 环境变量样例
├─ Dockerfile             # 可选：容器化部署
├─ public/
│  ├─ index.html          # 登录页 + 应用外壳 + 全部样式
│  ├─ app.js              # 前端逻辑（9 个视图 + 命令面板 + tour + 留言 + 权限渲染）
│  └─ mock.js             # 离线兜底数据（结构与 /api/bootstrap 一致）
├─ db/
│  ├─ gen_seed.js         # 生成 migration.sql（建表 + RLS + scrypt 种子 + 一次性 MCP Token）
│  └─ migration.sql       # 幂等迁移脚本（gen_seed 产物，可直接执行）
├─ tests/
│  ├─ verify.js           # 端到端断言（伪造会话 + REST + 权限矩阵 + OAuth 入口）
│  └─ mcp_probe.js        # 35 个 MCP 工具逐一验证 + 权限/范围/回滚
└─ docs/
   ├─ AGENT_HANDOFF.md    # 本文件
   └─ 使用说明.html        # 人看的简版
```

---

## 3. 环境变量（必填项标 *）
| 变量 | 说明 | 默认 |
|---|---|---|
| `PORT` | 监听端口 | `8081` |
| `HOST` | 监听地址 | `0.0.0.0` |
| `SUPABASE_URL` * | Supabase 项目 URL（无尾斜杠） | — |
| `SUPABASE_ANON_KEY` * | PostgREST 访问键（anon 或 service_role；本系统 RLS 全放行，靠应用层鉴权） | — |
| `SESSION_SECRET` * | 会话/绑定 cookie 的 HMAC 密钥，**务必改成随机长串** | `wb-project-synergy-2026`（仅开发兜底） |
| `DINGTALK_CLIENT_ID` * | 钉钉企业内部应用 AppKey/ClientId | 空（空则 OAuth 入口跳转 `/login?ding=notconfigured`） |
| `DINGTALK_CLIENT_SECRET` * | 钉钉企业内部应用 AppSecret/ClientSecret | 空 |

> QW Pages 动态页会自动注入 `SUPABASE_URL/SUPABASE_ANON_KEY/SUPABASE_INSTANCE_ID`；自托管需自行提供。`SESSION_SECRET` 在多处一致（服务端签发、`tests/verify.js` 伪造会话）。

---

## 4. 数据模型（10 张表）
所有表 **RLS 全放行**（策略 `wb_all_<table>`，`USING(true) WITH CHECK(true)`），**权限一律由服务端应用层把关**（服务端持 anon/service key）。除 `wb_tracking`、`wb_mcp_audit` 用 `BIGSERIAL` 自增主键外，其余用 **TEXT 主键**（种子用显式 id，`ON CONFLICT (id) DO NOTHING` 保证幂等）。

| 表 | 关键列 | 说明 |
|---|---|---|
| `wb_users` | id, name, account(唯一), **pwd_hash**, title, role(admin/member), img, online, dingtalk_userid/name/jobno/unionid/mobile/openid, created_at | 账号。**注意：`pwd_hash` 已被复用为「原子权限 JSON 数组」存储**（密码登录已移除）。 |
| `wb_clients` | id, name, contact, phone, email, industry, level(A/B/C), status(潜在/签约/暂停/流失), owner_id, address, note | 客户 |
| `wb_settlements` | id, client_id, project_id, amount, received, status(未开始/待回款/部分回款/已结清/逾期), due_date, paid_at, invoice_no, note | 结算 |
| `wb_projects` | id, code, name, client_id(必填), deadline, progress, highlight, members(JSON数组TEXT), extra, total, done, overdue, days_left, status, contract_amount, billing_status | 项目 |
| `wb_tasks` | id, title, project, owner_id, prio(P0/P1/P2), due("8月20日"), overdue, done, dir, lane(null=个人清单/todo/doing/review/done=看板), tags(JSON数组TEXT), sub("2/5"), files, comments, highlight, **start_day, end_day**(甘特起止,INT) | 任务 |
| `wb_events` | id, day(INT,8月几号), time, title, meta, color(lime/blue/orange/grey) | 日程 |
| `wb_messages` | id, user_id(会话对象), from_me, text, created_at | 站内留言 |
| `wb_tracking` | id(自增), user_id, event, detail, created_at | 埋点（事件枚举见 §9） |
| `wb_mcp_tokens` | id, **name**, token_hash(scrypt), role(admin/member), active, last_used_at, created_at | MCP Token。**注意：`name` 列被复用为 JSON `{label,owner_id,scopes}`**（兼容纯文本旧值）。 |
| `wb_mcp_audit` | id(自增), actor, actor_role, tool, method, target_table, target_id, before_data(JSON), after_data(JSON), status(success/failed/rolled_back), rollback_of, created_at, rolled_back_at | MCP 写操作审计 |

### ⚠️ 关键存储约定（因数据库迁移能力受限而采用，务必知悉）
本系统**没有** `wb_users.perms` / `wb_mcp_tokens.owner_id` / `wb_mcp_tokens.scopes` 独立列。为「免迁移」落地原子权限，复用了两处现有列：
1. **账号原子权限** → 存于 `wb_users.pwd_hash`，值为权限 key 的 JSON 数组字符串（如 `["clients","client.create"]`）。`permsOf(user)=JSON.parse(pwd_hash)`；空/非法→`[]`→回退默认权限。
2. **MCP Token 的绑定账号 + 工具范围** → 存于 `wb_mcp_tokens.name`，值为 `JSON.stringify({label,owner_id,scopes})`。`unpackTokenName()` 解析；纯文本旧值（如种子 tk1/tk2）回退为 `{label:原文, owner_id:'', scopes:[]}`。

> 若你的环境**可以**跑数据库迁移，建议新增 `wb_users.perms`、`wb_mcp_tokens.owner_id/scopes` 三列并把上述读写迁过去（更语义化）。当前代码只读写 `pwd_hash`/`name`，二者不要混用。

---

## 5. 鉴权与会话
### 5.1 用户登录（仅钉钉 OAuth2 授权码免登）
**已移除**：账号密码登录、注册、演示匹配登录（`/auth/login`、`/auth/register`、`POST /auth/dingtalk` 均不存在，返回 404）。

流程：
1. 前端「钉钉登录」→ `GET /auth/dingtalk/oauth` → 302 到
   `https://login.dingtalk.com/oauth2/auth?redirect_uri=<origin>/auth/dingtalk/callback&response_type=code&client_id=<ID>&scope=openid&state=<rand>&prompt=consent`
2. 钉钉回调 `GET /auth/dingtalk/callback?authCode=...`（兼容 `code`）：
   - `POST https://api.dingtalk.com/v1.0/oauth2/userAccessToken {clientId,clientSecret,code,grantType:'authorization_code'}` → `accessToken`（响应含 `openId/corpId`）。
   - `GET https://api.dingtalk.com/v1.0/contact/users/me`（头 `x-acs-dingtalk-access-token`）→ `{nick,unionId,openId,mobile,...}`。
   - **诊断**：每次回调把 `users/me` 原始返回写入 `wb_tracking`（event=`钉钉登录诊断`），排查用。
   - 匹配 `findUserByDing`：`unionId > openId > mobile > 唯一 nick`（`nickMatchesAccount` 比对 name / dingtalk_name，支持「冯杰楠【木兰】」括号花名）。命中→写会话→302 `/`。
   - 未命中但有 `openId/unionId`→写**签名 pending cookie** `wb_ding_pending`（含 uni/oid/nick/mob，10 分钟）→302 `/login?bind=1`。
   - `users/me` 无权限（403 AccessTokenPermissionDenied）时，用 `userAccessToken` 返回的 `openId` 兜底，仍可进入绑定。
3. **首次自助绑定** `POST /auth/dingtalk/bind {user_id}`：校验 pending cookie → **一致性核验**（`nickMatchesAccount(pend.nick, 账号)`，不一致 403）→ 账号未被绑定（否则 409）→ 回写 `dingtalk_unionid/openid/mobile` → 写会话 → 前端跳 `/`。
   - 绑定候选 `GET /auth/dingtalk/roster`：仅返回**未绑定 且 与 pending.nick 一致**的账号 `{nick,needAdmin,candidates[]}`。
4. `GET /auth/me`（当前会话）、`POST /auth/logout`（清 cookie）。

**钉钉应用前置条件**：① 开通「个人信息读权限」(`Contact.User.Read`) 才能从 `users/me` 拿到 nick/unionId（否则走 openId 兜底 + 自助绑定）；② 在开放平台「重定向 URL」加白 `<部署域名>/auth/dingtalk/callback`。

### 5.2 会话
- HMAC-SHA256 签名的 **HttpOnly Cookie** `wb_session`，`SameSite=Lax`，TTL 7 天，载荷 `{uid,account,name,role,title,img,exp}`，密钥 `SESSION_SECRET`。重启不失效。
- **权限实时刷新**：每个 `/api/*` 请求都会 `getRow('wb_users', me.id)` 重新载入 `role` 与有效权限（管理员改授权后**即时生效**，无需重登）。

---

## 6. 权限模型（原子化）
### 6.1 权限目录（`PERM_CATALOG`，28 个原子 key，分 4 组）
- **模块查看**：`overview, clients, projects, calendar, tasks, members, insights, admin`
- **客户与结算**：`client.create/edit/delete`, `settlement.create/edit/delete`
- **项目/任务/日程**：`project.create/edit/delete`, `task.create/edit/delete/move`, `event.create/delete`
- **后台/MCP/数据**：`account.manage, mcp.token.manage, mcp.audit.view, mcp.rollback, data.import, data.export`

`VIEW_KEYS = [overview,clients,projects,calendar,tasks,members,insights,settings,admin]`（导航；`settings` 人人可见）。

### 6.2 有效权限 `effPerms(user)`
- `role==='admin'` → **全部权限**（绕过）。
- 否则取 `permsOf(user)`（即 `pwd_hash` 里的 JSON 数组）；为空 → 回退 `DEFAULT_MEMBER_PERMS`：
  `[overview,clients,projects,calendar,tasks,members,client.create,client.edit,settlement.create,settlement.edit,task.create,task.edit,task.move,data.import]`
  （即默认成员：可看常规模块、增改客户/结算/任务；**不可删除、不可新建项目/日程、无后台/数据看板**）。

### 6.3 强制点
- **服务端**（权威）：每个 `/api/*` 端点 `requirePerm('<key>')`；无权 403。映射见 §8。
- **前端**（仅展示）：`WB.can(key)` 决定按钮/区块显隐；`allowed_views` 由权限推导决定导航。**前端隐藏≠安全，服务端必拦。**
- **MCP**：`TOOL_PERM[tool]` → 所需权限；再与 Token `scopes` 取交集（§7）。

### 6.4 管理入口
管理后台「成员账号」：添加账号（姓名/花名拼音账号/岗位/角色/可选钉钉信息）、**「权限」按钮**（分组开关授权，写回 `pwd_hash`）、改角色、解绑钉钉、删除（不可删自己）。`GET /api/perm-catalog` 返回目录供前端渲染。

---

## 7. MCP 协同层
- **端点**：`POST /mcp`，JSON-RPC 2.0，方法 `initialize` / `tools/list` / `tools/call`；`GET /mcp` 返回服务信息。
- **鉴权**：请求头 `Authorization: Bearer <TOKEN>` 或 `x-mcp-token: <TOKEN>`。Token 库存 **scrypt hash**（`token_hash`），明文仅创建时返回一次。无/错/停用 Token → 401。
- **Token 有效权限**：`role==='admin'` → 全部；否则取 `name.owner_id` 绑定账号的 `effPerms`（无绑定 → `DEFAULT_MEMBER_PERMS`）；再与 `name.scopes`（工具白名单，空=不限）取交集。
- **返回**：成功 `result.structuredContent = {ok:true,data}`；失败 HTTP 4xx + `{ok:false,error}`。
- **审计**：所有写操作（create/update/delete/move/toggle/assign_client/import/batch_*）→ 先读 `before_data`、写库、写 `wb_mcp_audit`（actor/role/tool/method/target/before/after/status）、并写 `wb_tracking`（event=`MCP调用`）。
- **回滚**：`mcp.rollback {audit_id}` 或 `POST /api/mcp/rollback/:id`。规则：`before=null`（新增）→删除记录；`before` 存在→还原；**数组**（批量）→逐条处理；回滚后原审计置 `rolled_back` 并新增一条 `method=rollback, rollback_of=原id`。

### 7.1 35 个工具与所需权限（`TOOL_PERM`）
| 工具 | 所需权限 |
|---|---|
| client.list / client.get / settlement.list | `clients` |
| project.list / project.get | `projects` |
| task.list / task.get | `tasks` |
| client.create / client.batch_create | `client.create` |
| client.update / client.batch_update | `client.edit` |
| client.delete / client.batch_delete | `client.delete` |
| settlement.create / settlement.batch_create | `settlement.create` |
| settlement.update | `settlement.edit` |
| settlement.delete | `settlement.delete` |
| project.create / project.batch_create | `project.create` |
| project.update / project.assign_client | `project.edit` |
| project.delete | `project.delete` |
| task.create / task.batch_create | `task.create` |
| task.update / task.toggle / task.batch_update / task.batch_toggle | `task.edit` |
| task.move / task.batch_move | `task.move` |
| task.delete / task.batch_delete | `task.delete` |
| data.import | `data.import` |
| mcp.audit.list | `mcp.audit.view` |
| mcp.rollback | `mcp.rollback` |

`data.import` 入参：`{table: wb_clients|wb_settlements|wb_projects|wb_tasks, format:'csv'|'json', csv:'首行列名...' | items:[...] }`；内置带引号转义的 CSV 解析 + 数值/布尔列自动转型；整批写一条 `method=import` 审计（可整批回滚）。

调用示例：
```bash
curl -X POST $BASE/mcp -H "Content-Type: application/json" \
  -H "Authorization: Bearer <TOKEN>" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"client.list","arguments":{}}}'
```
接入其他 Agent 的 MCP（HTTP 型）：`url=<部署域名>/mcp`，`headers.Authorization=Bearer <TOKEN>`。

---

## 8. REST API 一览（均需 `wb_session`，除标注外）
| 方法 路径 | 权限 | 说明 |
|---|---|---|
| GET `/auth/me` | 登录 | 当前用户 |
| POST `/auth/logout` | — | 退出 |
| GET `/auth/dingtalk/oauth` | 公开 | 302 到钉钉授权 |
| GET `/auth/dingtalk/callback` | 公开 | 回调换 token/匹配/绑定 |
| GET `/auth/dingtalk/roster` | 公开(读 pending) | 绑定候选（一致性过滤） |
| POST `/auth/dingtalk/bind` | pending cookie | 一致性核验后绑定并建会话 |
| GET `/api/bootstrap` | 登录 | 一次拉全量（按权限过滤任务/视图） |
| GET/POST `/api/users`、PATCH/DELETE `/api/users/:id` | `account.manage` | 账号管理（perms 写 `pwd_hash`；`unbind` 清钉钉绑定） |
| GET `/api/perm-catalog` | `account.manage` | 权限目录 |
| GET/POST `/api/clients`、PATCH/DELETE `/api/clients/:id` | `clients`/`client.create`/`client.edit`/`client.delete` | 客户 |
| GET/POST `/api/settlements`、PATCH/DELETE `/api/settlements/:id` | 同上 settlement.* | 结算（GET 支持 `?client_id=`） |
| POST `/api/projects` | `project.create` | 新建项目（`client_id` 必填） |
| POST `/api/tasks`、`/api/tasks/move`、`/api/tasks/toggle`、PUT/DELETE `/api/tasks/:id` | `task.create`/`task.move`/`task.edit`/`task.delete` | 任务（PUT 支持 `start_day/end_day/due` 甘特改期） |
| GET/POST `/api/events`、DELETE `/api/events/:id` | 登录/`event.create`/`event.delete` | 日程 |
| POST `/api/messages` | 登录 | 留言（触发自动回复语料） |
| POST `/api/track` | 登录 | 埋点 |
| GET `/api/admin/stats`、`/api/admin/table/:表名` | `admin` | 后台统计 / 白名单表浏览 |
| GET/POST `/api/mcp/tokens`、PATCH `/api/mcp/tokens/:id` | `mcp.token.manage` | Token（POST 支持 `owner_id`/`scopes`） |
| GET `/api/mcp/audit` | `mcp.audit.view` | 审计（支持 tool/target_table/actor/from/to 过滤） |
| POST `/api/mcp/rollback/:id` | `mcp.rollback` | 回滚 |

响应统一 `{ok:true,data}` 或 `{ok:false,error}`。

---

## 9. 埋点事件枚举（`wb_tracking.event`）
`page_view 登录 退出 完成任务 恢复任务 看板拖拽 新建日程 删除日程 新建项目 新建任务 发送留言 打开演示文档 文件预览 打开留言面板 搜索 完成指引 新建客户 编辑客户 删除客户 新建结算 编辑结算 删除结算 新建账号 编辑账号 删除账号 MCP调用 MCP回滚 钉钉登录诊断 导出`

---

## 10. 部署
### A. 自托管（推荐用于分发）
1. 准备 Supabase/Postgres（需 PostgREST，Supabase 自带）。
2. 建库：在你的库执行 `db/migration.sql`（幂等）。**或** `node db/gen_seed.js` 重新生成（会**打印一次性 MCP Token 明文**，请保存；分发用建议各自重新生成）。
3. 配置环境变量（见 `.env.example`）。
4. 启动：`node server.js`（或 `npm start`）。
5. 钉钉开放平台：把 `<部署域名>/auth/dingtalk/callback` 加入「重定向 URL」；开通「个人信息读权限」。
6. 首个管理员：种子里 `月夜/木兰/夏花` 为 admin。用其钉钉扫码登录（首次进绑定页选本人账号）→ 后台加其他账号。
### B. Docker
`docker build -t workbench . && docker run -p 8081:8081 --env-file .env workbench`（见 `Dockerfile`）。
### C. QW Pages 动态页
`provision_database` → `apply_migration`(db/migration.sql) → `publish`(dynamic, entrypoint=server.js, port=8081, with_database=true)。**注意**：该能力属付费/团队档，个人免费版会被套餐拦截（`your plan does not include the database feature`）。

---

## 11. 测试
两脚本均通过环境变量配置，无需改源码：
```bash
export WB_BASE=https://your-host           # 默认 http://localhost:8081
export SESSION_SECRET=<与服务端一致>        # verify 伪造会话用
export WB_MCP_ADMIN=<admin token 明文>
export WB_MCP_MEMBER=<member token 明文>
node tests/verify.js       # REST + 权限矩阵 + OAuth 入口 + 账号CRUD + 绑定 + 甘特工期
node tests/mcp_probe.js    # 35 个 MCP 工具逐一 + member/scope 越权 403 + 审计回滚 + 自动清理
```
> `verify.js` 用 `SESSION_SECRET` 伪造 admin(u1)/member(u7) 会话 cookie（Node fetch 会丢弃手设 Cookie，故脚本内用 `curl -b`）。`mcp_probe.js` 用 `-d @file` 传 UTF-8 body（避免 Windows argv 中文损坏）。两脚本都会自建并清理临时数据。

---

## 12. 安全须知
- `SESSION_SECRET` 必须改为随机长串；泄露=可伪造任意会话。
- 钉钉 `clientSecret` **只经环境变量**注入，分发包内已移除硬编码（`server.js` 回退为空）。
- MCP Token 明文仅创建时返回一次（库存 scrypt hash）；分发包的 `migration.sql` 里种子 Token 明文**未随包提供**，请部署后自行创建或重新 `gen_seed`。
- RLS 全放行是**有意设计**（服务端持钥 + 应用层鉴权）。若把数据库 anon key 暴露到浏览器或做公网多租户，需改用 service_role 且收紧 RLS。
- admin 可授予任意权限（含 delete/rollback）；授权即权力，谨慎分配。
- 自助绑定依赖「钉钉昵称 ↔ 账号 dingtalk_name/name 一致性」；管理员须保证账号的钉钉姓名登记准确，否则本人无法绑定（会被 403 拦，防越权认领）。

---

## 13. 已知限制 / 待办
- 权限存 `pwd_hash`、Token 元数据存 `name`（JSON）属**迁移受限下的折中**；可迁移环境建议改独立列。
- 甘特窗口硬编码 8月17–30（演示锚定 2026-08，今天 18 号）；`docs`(4 份对齐文档)、`milestones`(21/26)、团队近况指标等为服务端常量，非入库。
- 种子钉钉花名册映射（月夜=杨瑒…）是**特定组织**数据，换组织需在后台改各账号钉钉信息或改 `gen_seed.js`。
- OAuth 未做 `state` 防伪校验持久化（仅随机透传）；高安全场景建议加 state 存储校验。
- 无文件真实上传（文件区为预览占位）；如需，按 base64 入库扩展。

---

## 14. 扩展指引（给二次开发 Agent）
- **加视图/页面**：`public/app.js` 里加 `viewXxx()` 并在 `renderView` 的 `map` 注册；导航在 `NAV` + 后端 `VIEW_KEYS`/`allowed_views`。
- **加业务表**：`server.js` 的 `COLS` 加白名单 + `db/gen_seed.js` 加 DDL/种子 + `ADMIN_TABLES` 加表名（后台浏览器可见）。
- **加原子权限**：`PERM_CATALOG` 加 key → 端点用 `requirePerm(key)` → 前端 `can(key)`；若有对应 MCP 工具，在 `TOOL_PERM` 映射。
- **加 MCP 工具**：`MCP_TOOLS` 名单加 `ent.act` → `callMcpTool` 加分支 → `TOOL_PERM` 映射权限。
- 改完务必 `node --check server.js public/app.js`，再跑 `tests/`。
