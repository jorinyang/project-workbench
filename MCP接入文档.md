# 项目协同工作台 · MCP 接入文档（Agent 版）

> 面向：接工作台数据的 AI Agent / 平台 / 自动化脚本
> 端点：`https://wb.example.com/mcp`
> 协议：JSON-RPC 2.0 over HTTP（MCP Streamable HTTP 风格，无 SSE、无 session 头）
> 协议版本：`2024-11-05`　服务名：`project-workbench-mcp` v1.0.0
> 工具数：**35**
> 本文所有内容均取自部署实例的实际返回值与源码，非推测。

---

## 一、端点与握手

| 项 | 值 |
|---|---|
| URL | `https://wb.example.com/mcp` |
| 方法 | `POST`（JSON-RPC）+ `GET`（服务信息，可不鉴权？**否，GET 也不需要 Token**，见下） |
| Content-Type | `application/json` |
| 鉴权头 | `Authorization: Bearer <TOKEN>` 或 `x-mcp-token: <TOKEN>` |
| 超时 | 服务端函数 60s；建议客户端设 30s |
| 编码 | UTF-8 |

> `GET /mcp` 返回服务自述、不校验 Token：
> ```json
> {"ok":true,"data":{"server":"project-workbench-mcp","transport":"json-rpc-over-http","methods":["initialize","tools/list","tools/call"]}}
> ```
> 可以用它做连通性探测。**真正的 `POST /mcp` 一律要 Token。**

### 1.1 initialize

请求：
```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}
```
响应：
```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "protocolVersion": "2024-11-05",
    "capabilities": { "tools": {} },
    "serverInfo": { "name": "project-workbench-mcp", "version": "1.0.0" },
    "role": "admin"
  }
}
```
`result.role` 会如实告诉你这个 Token 是 `admin` 还是 `member` —— **建议每次接入先读它**，据此决定后续调用策略。

### 1.2 tools/list

```json
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
```
响应：`result.tools[] = { name, description, inputSchema }`（35 条）

> ⚠️ **`inputSchema` 是宽松的「共享大 schema」**：所有实体类工具共用同一份 properties
> （`id / fields / lane / done / client_id / items / ids / table / format / csv`），
> 审计类工具共用另一份（`id / audit_id / tool / target_table / actor`）。
> **不要靠 inputSchema 判断某个工具该传什么**，按本文第五节的参数表来。

### 1.3 tools/call

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call",
 "params":{"name":"client.list","arguments":{}}}
```

### 1.4 完整握手顺序（客户端按这个走，服务端已全部支持）

MCP 的握手是**两段**，第二段是**通知**，很容易被漏掉：

```
① POST initialize              → 200，返回 protocolVersion 2024-11-05 / capabilities.tools
② POST notifications/initialized （无 id，JSON-RPC 通知）
                               → 202 Accepted，body 为空
③ 之后才是 tools/list、tools/call 等
```

服务端对**所有**通知（`method` 以 `notifications/` 开头，或整个请求没有 `id`）一律回
**202 + 空 body**。第 ② 步如果返回 4xx，客户端会直接判定上游失败：轻则报错，重则把整条连接拉黑
（千问办公和 WorkBuddy 都踩过这个坑 —— WorkBuddy 还会因此退回老的 SSE 传输，再报一个
`SSE error: Invalid content type, expected "text/event-stream"`，看着像另一个问题，其实是同一个根因）。

另外 `ping` 也是支持的，返回空的 `result`。

### 1.5 GET /mcp 的语义

本服务**不提供服务端主动推送**（没有 SSE 流），所以：

| 请求 | 响应 |
|---|---|
| `GET /mcp` 且 `Accept` 明确要 `text/event-stream` | **405 Method Not Allowed**（`Allow: POST`）—— 规范允许这样告诉客户端「这里没有 SSE 流」，客户端应改用 POST |
| `GET /mcp` 其它情况 | 200 + 一份服务自述 JSON，纯为排障方便 |

> 如果你的客户端是**只支持老 SSE 传输**的（配置里写的是 `type: "sse"`，不是 Streamable HTTP），
> 它连不上是正常的 —— 请改成 Streamable HTTP。老 SSE 传输在 MCP 规范里已被废弃，本服务未实现。

---

## 二、鉴权

### 2.1 拿 Token

**给自己用（推荐）：走工作台的「MCP 接入」自助页**

登录 `https://wb.example.com` → 左侧导航 **MCP 接入** → 点「生成我的 Token」。
服务端会创建一把**绑定到当前登录账号**的 Token 并返回明文（仅此一次），页面同时给出填好的配置片段。

对应接口：

```http
POST /api/my/mcp-access
Cookie: wb_session=<你自己的登录会话>

→ {"ok":true,"data":{"id":"tk_ab12cd34","token":"wb_mcp_member_9f3c…","message":"…"}}
```

- **任何登录用户都能调**，不需要 `mcp.token.manage` —— 但它发出来的 Token 权限**永远等于调用者账号的原子权限**，所以不存在越权：他能用 MCP 做的，就是在网页上能做的那些事。
- **一人一把**：再次调用会把该账号此前领的自助 Token 全部停用，返回一把新的。
- 自助 Token 的标签是 `自助接入 · <姓名>`，在管理后台的 Token 列表里能按归属人看出来。
- 该账号的自助 Token 元数据（不含明文/哈希）也会随 `/api/bootstrap` 返回在 `data.mcp.selfToken` 里。

**给团队统一发：走管理后台（需 `mcp.token.manage`）**

```http
POST /api/mcp/tokens
Cookie: wb_session=<管理员会话>
Content-Type: application/json

{ "name": "报表机器人", "role": "member", "owner_id": "u7", "scopes": ["task.list","task.create"] }
```

响应（**明文只此一次**）：
```json
{"ok":true,"data":{"id":"tk_ab12cd34","token":"wb_mcp_member_9f3c...","message":"Token 明文仅此一次可见，请妥善保存"}}
```

改已有 Token（**服务端已支持，界面上的「编辑」按钮就是调它**）：

```http
PATCH /api/mcp/tokens/tk_ab12cd34
{ "name": "新名称", "role": "admin", "owner_id": "u4", "scopes": ["task.list"], "active": true }
```

`scopes: []` 表示不限范围；`owner_id: ""` 表示解绑（回落到角色默认权限）。
改完即时生效，**Token 明文不变，调用方不用改配置**。

| 入参 | 必填 | 说明 |
|---|---|---|
| `name` | 是 | Token 显示名 |
| `role` | 否 | `admin` / `member`，默认 `member` |
| `owner_id` | 否 | 绑定到某个账号，权限按该账号算；不填则按「普通成员默认权限」 |
| `scopes` | 否 | 工具白名单数组，如 `["task.list","task.update"]`；**空数组 = 不限** |

Token 明文以 `wb_mcp_` 开头。服务端只存 **scrypt 哈希**，丢了只能重建。
创建/停用/改范围：`GET /api/mcp/tokens`、`PATCH /api/mcp/tokens/:id`。

### 2.2 权限判定的三重收敛（Agent 必须理解）

一次 `tools/call` 要**同时**过三关，任何一关不过都返回 **403**：

```
第 1 关  工具 → 所需原子权限
         映射表见第五节「所需权限」列。Token 的有效权限集合里没有这个 key → 403

第 2 关  Token 的有效权限从哪来
         role === "admin"        → 全部 29 个原子权限
         role === "member" 且绑定了 owner_id → 取该账号的有效权限
         role === "member" 未绑定 owner_id   → 普通成员默认 14 项

第 3 关  Token 的 scopes 白名单（若创建时填了）
         工具名不在白名单里 → 403（错误文案："该 Token 未授权此工具：<name>"）
```

**普通成员默认 14 项权限**（未绑定账号时）：
`overview, clients, projects, calendar, tasks, members, client.create, client.edit, settlement.create, settlement.edit, task.create, task.edit, task.move, data.import`

**因此：一个未绑定账号的 member Token，`task.delete` / `client.delete` / `mcp.rollback` / `mcp.audit.list` / `project.create` 全部会被 403。**

### 2.3 鉴权失败的响应

| 情况 | HTTP | Body |
|---|---|---|
| 没带 Token | 401 | `{"ok":false,"error":"缺少 MCP Token"}` |
| Token 错误 / 已停用 | 401 | `{"ok":false,"error":"MCP Token 无效或已停用"}` |

> 鉴权失败走的是 **HTTP 状态码 + 自定义 body**，不是 JSON-RPC 的 `error` 对象。客户端要按 HTTP 层解析。

---

## 三、响应格式

### 3.1 成功

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "result": {
    "content": [ { "type": "text", "text": "<structuredContent 的 JSON 字符串>" } ],
    "structuredContent": <对象>
  }
}
```

**取数据用 `result.structuredContent`**，它**一定是个对象**（`content[0].text` 是同一个对象的字符串形式，
两者内容一致，兼容只认 content 的客户端）。

> ⚠️ **`structuredContent` 一定是对象，不是数组 —— 这是 MCP 规范的硬要求。**
> 规范的字段类型是 `Record<string, unknown>`，官方 SDK 会做 schema 校验，
> 返回数组会被判 `Invalid result for tools/call ... path: ["structuredContent"]` 而让整条连接失败
> （DeepSeek Harness 用的就是这个 SDK）。
>
> 所以**列表类工具的返回值被包了一层**，形如：

| 工具 | `structuredContent` 长这样 |
|---|---|
| `client.list` / `settlement.list` / `project.list` / `task.list` / `mcp.audit.list` | `{"data": [ ... ]}` |
| `client.get` / `task.get` / `project.get`（返回单条） | 记录对象本身，**没有外层包装** |
| `*.create` / `*.update` / `*.toggle` / `*.move` 等 | 改动后的记录对象本身 |
| `*.delete` | `{"id":"c_xxx","deleted":true}` |
| `*_batch_*` | `{"count":N,"rows":[...]}` 或 `{"count":N,"deleted":[...]}` |
| `data.import` | `{"count":N,"rows":[...]}` |
| `mcp.rollback` | `{"rolled_back":148,"table":"wb_clients","id":"c_xxx"}` |

判断是否被包装的稳妥写法：

```js
const payload = (o && typeof o === 'object' && !Array.isArray(o) &&
                 Array.isArray(o.data) && Object.keys(o).length === 1) ? o.data : o
```

### 3.2 业务失败（工具执行出错）

HTTP 4xx + **扁平对象**（注意：**不是** `{"jsonrpc":...,"error":{...}}`）：

```json
{"ok": false, "error": "无此操作权限（需授权：task.delete）"}
```

**Agent 必须同时检查 HTTP 状态码和 `body.ok`。** 只看 `result` 字段会把 403 当成空结果。

---

## 四、数据模型与字段白名单

写操作（`fields` / `items[]`）**只接受下列列**，其余字段会被**静默丢弃**（不报错，容易踩坑）。

| 表 | 可写字段 |
|---|---|
| `wb_clients`（客户） | `name, contact, phone, email, industry, level, status, owner_id, address, note` |
| `wb_settlements`（结算） | `client_id, project_id, amount, received, status, due_date, paid_at, invoice_no, note` |
| `wb_projects`（项目） | `code, name, client_id, deadline, progress, highlight, members, extra, total, done, overdue, days_left, status, contract_amount, billing_status` |
| `wb_tasks`（任务） | `title, project, owner_id, prio, due, overdue, done, dir, lane, tags, sub, files, comments, highlight, start_day, end_day` |
| `wb_events`（日程） | `day, time, title, meta, color` |
| `wb_messages`（留言） | `user_id, from_me, text` |

**读操作会返回全部列**，另外还会把 JSON 字符串列自动解析成数组：

| 列 | 读出来是 | 写进去要 |
|---|---|---|
| `wb_projects.members` | `string[]` | 数组或 JSON 字符串都可以 |
| `wb_tasks.tags` | `string[]` | 同上 |

### 枚举取值（照抄，别自创）

| 字段 | 可选值 |
|---|---|
| `wb_clients.level` | `A` / `B` / `C` |
| `wb_clients.status` | `潜在` / `签约` / `暂停` / `流失` |
| `wb_settlements.status` | `未开始` / `待回款` / `部分回款` / `已结清` / `逾期` |
| `wb_tasks.prio` | `P0` / `P1` / `P2` |
| `wb_tasks.lane` | `null`（个人清单，不上看板）/ `todo` / `doing` / `review` / `done` |
| `wb_events.color` | `lime` / `blue` / `orange` / `grey` |
| `wb_tasks.start_day` / `end_day`、`wb_events.day` | 整数（「8 月几号」，如 `18`） |
| `wb_tasks.due` | 自由文本，如 `"8月20日"` |

### ID 规则

- 种子数据用短 id：客户 `c1..c4`、项目 `p1..p4`、任务 `t1..t17` 和看板任务 `k1..k10`、账号 `u1..u8`
- 新建时服务端自动生成 `<首字母>_<8位>`，如 `c_6aeac0b5`、`t_d6de12b7`、`p_xxx`、`s_xxx`
- id 由服务端生成，**`fields` 里的 `id` 会被忽略**

### 数据规模（当前实例实况）

8 个账号、4 个客户、4 个项目、27 个任务、17 条日程、5 笔结算。

---

## 五、35 个工具完整清单

### 5.1 通用参数语义

| 参数 | 类型 | 用在哪 | 说明 |
|---|---|---|---|
| `id` | string | get / update / delete / move / toggle / assign_client | 目标记录 id |
| `fields` | object | create / update | 要写的字段（受第四节白名单限制） |
| `items` | array | batch_create / batch_update | 对象数组；**batch_update 每项必须含 `id`** |
| `ids` | array | batch_delete / batch_move / batch_toggle | id 数组 |
| `lane` | string | task.move / task.batch_move | 目标泳道 |
| `done` | boolean | task.toggle / task.batch_toggle | 目标状态；**不传 = 取反** |
| `client_id` | string | project.create / project.assign_client / settlement.list / project.list | 客户 id；list 时作过滤条件 |
| `owner_id` | string | task.list（过滤） | 按负责人过滤任务 |
| `table` | string | data.import | `wb_clients` / `wb_settlements` / `wb_projects` / `wb_tasks` |
| `format` | string | data.import | `csv` / `json` |
| `csv` | string | data.import | CSV 文本，首行列名 |
| `audit_id` | string/number | mcp.rollback | 要回滚的审计记录 id（也接受 `id`） |
| `tool` `target_table` `actor` | string | mcp.audit.list | 过滤条件 |

### 5.2 客户 `wb_clients`

| 工具 | 说明 | 所需权限 | 主要参数 | 返回 |
|---|---|---|---|---|
| `client.list` | 列客户 | `clients` | — | `Client[]` |
| `client.get` | 取单个客户 | `clients` | `id` | `Client` |
| `client.create` | 新建客户 | `client.create` | `fields` | `Client` |
| `client.update` | 改客户 | `client.edit` | `id`, `fields` | `Client`（改后） |
| `client.delete` | 删客户 | `client.delete` | `id` | `{id, deleted:true}` |
| `client.batch_create` | 批量新建 | `client.create` | `items[]` | `{count, rows[]}` |
| `client.batch_update` | 批量修改 | `client.edit` | `items[]`（含 id） | `{count, rows[]}` |
| `client.batch_delete` | 批量删除 | `client.delete` | `ids[]` | `{count, deleted[]}` |

### 5.3 结算 `wb_settlements`

| 工具 | 说明 | 所需权限 | 主要参数 | 返回 |
|---|---|---|---|---|
| `settlement.list` | 列结算（可按客户过滤） | `clients` | `client_id`? | `Settlement[]` |
| `settlement.create` | 新建结算 | `settlement.create` | `fields` | `Settlement` |
| `settlement.update` | 改结算 | `settlement.edit` | `id`, `fields` | `Settlement` |
| `settlement.delete` | 删结算 | `settlement.delete` | `id` | `{id, deleted:true}` |
| `settlement.batch_create` | 批量新建 | `settlement.create` | `items[]` | `{count, rows[]}` |

> 结算**没有** `get`、`batch_update`、`batch_delete`。

### 5.4 项目 `wb_projects`

| 工具 | 说明 | 所需权限 | 主要参数 | 返回 |
|---|---|---|---|---|
| `project.list` | 列项目（可按客户过滤） | `projects` | `client_id`? | `Project[]` |
| `project.get` | 取单个项目 | `projects` | `id` | `Project` |
| `project.create` | 新建项目 | `project.create` | `fields`（`name` 必填，`client_id` 可放 `fields` 或顶层） | `Project` |
| `project.update` | 改项目 | `project.edit` | `id`, `fields` | `Project` |
| `project.delete` | 删项目 | `project.delete` | `id` | `{id, deleted:true}` |
| `project.assign_client` | 换客户 | `project.edit` | `id`, `client_id` | `Project` |
| `project.batch_create` | 批量新建 | `project.create` | `items[]` | `{count, rows[]}` |

> 项目**没有** `batch_update` / `batch_delete`。

### 5.5 任务 `wb_tasks`

| 工具 | 说明 | 所需权限 | 主要参数 | 返回 |
|---|---|---|---|---|
| `task.list` | 列任务（可按负责人过滤） | `tasks` | `owner_id`? | `Task[]` |
| `task.get` | 取单个任务 | `tasks` | `id` | `Task` |
| `task.create` | 新建任务 | `task.create` | `fields` | `Task` |
| `task.update` | 改任务 | `task.edit` | `id`, `fields` | `Task` |
| `task.delete` | 删任务 | `task.delete` | `id` | `{id, deleted:true}` |
| `task.move` | 换泳道（看板拖拽） | `task.move` | `id`, `lane` | `Task` |
| `task.toggle` | 完成/恢复（不传 `done` 则取反） | `task.edit` | `id`, `done`? | `Task` |
| `task.batch_create` | 批量新建 | `task.create` | `items[]` | `{count, rows[]}` |
| `task.batch_update` | 批量修改 | `task.edit` | `items[]`（含 id） | `{count, rows[]}` |
| `task.batch_move` | 批量换泳道 | `task.move` | `ids[]`, `lane` | `{count, rows[]}` |
| `task.batch_toggle` | 批量完成/恢复 | `task.edit` | `ids[]`, `done` | `{count, rows[]}` |
| `task.batch_delete` | 批量删除 | `task.delete` | `ids[]` | `{count, deleted[]}` |

> **`lane` 传 `null` 或空字符串会把任务移出看板**（回到个人清单）。

### 5.6 数据导入

| 工具 | 说明 | 所需权限 | 参数 | 返回 |
|---|---|---|---|---|
| `data.import` | 批量灌入客户/结算/项目/任务 | `data.import` | `table`（必填）, 二选一：`csv` 文本 或 `items[]`（也接受 `rows[]`） | `{count, rows[]}` |

- CSV 首行必须是列名，支持带引号转义
- 数值列自动转型、布尔列自动识别
- id 自动生成
- **整批只写一条审计记录**，可以**整批回滚**
- 非法表名 → 400；解析到 0 行 → 400

因为 `client_id` 本身就在 `wb_projects` 的白名单列里，所以**放 `fields` 里或放顶层都能生效**（已实测）：

```json
{"name":"project.create","arguments":{"fields":{"name":"某项目","client_id":"c1"}}}
{"name":"project.create","arguments":{"fields":{"name":"某项目"},"client_id":"c1"}}
```

两种写法结果一致。`.project.assign_client` 则只从**顶层** `client_id` 取。

### 5.7 审计与回滚

| 工具 | 说明 | 所需权限 | 参数 | 返回 |
|---|---|---|---|---|
| `mcp.audit.list` | 查审计（倒序，最多 200 条） | `mcp.audit.view` | `tool`? `target_table`? `actor`? | `Audit[]` |
| `mcp.rollback` | 回滚某次写操作 | `mcp.rollback` | `audit_id`（也接受 `id`） | 见 §7 |

---

## 六、限额

| 项 | 限制 |
|---|---|
| `list` 类返回 | 最多 **500** 条 |
| `mcp.audit.list` | 最多 **200** 条，按 id 倒序 |
| 单次请求体 | 服务端读到 4 MB 会断开（`readBody` 上限） |
| 函数执行 | 60 秒超时 |
| 单实例并发 | 10 |

> 数据量大时**不要靠 list 拉全量**，用 `data.import` 反向灌、或者按 `client_id` / `owner_id` 过滤。

---

## 七、审计与回滚语义

**每一次写操作**（create / update / delete / move / toggle / assign_client / import / batch_*）
都会往 `wb_mcp_audit` 写一条，包含：

| 列 | 内容 |
|---|---|
| `actor` / `actor_role` | Token 显示名 / 角色 |
| `tool` / `method` | 工具名 / 实际动作 |
| `target_table` / `target_id` | 目标表 / 目标 id（批量是逗号分隔） |
| `before_data` | **改动前的完整记录**（新增时为字符串 `"null"`） |
| `after_data` | 改动后的完整记录（删除时为字符串 `"null"`） |
| `status` | `success` / `failed` / `rolled_back` |
| `rollback_of` | 若这条本身是回滚动作，指向原审计 id |

> ⚠️ **`before_data` / `after_data` 是 TEXT 列，里面装的是 JSON 字符串，必须先 `JSON.parse` 才能当对象用。**
> 而且**空值不是 JSON `null`，是 4 个字符的字符串 `"null"`**（服务端写入时 `JSON.stringify(null)` 的结果）。
> 所以判断「这次是不是新增操作」不要写 `before_data === null`，要写成：
>
> ```js
> const isCreate = (r) => {
>   const b = r.before_data
>   if (b === null || b === undefined || b === 'null' || b === '') return true
>   try { return JSON.parse(b) === null } catch { return false }
> }
> ```
>
> 服务端自己的回滚逻辑就是这么容错的，Agent 侧照做即可。

### 回滚规则（`mcp.rollback {audit_id}`）

| 原操作 | 回滚行为 |
|---|---|
| 新增（`before_data = null`） | 删除该记录 |
| 修改 / 删除（`before_data` 存在） | 用 `before_data` 还原 |
| 批量（`before_data` 是数组） | 逐条处理 |
| 导入 | 整批撤销 |

回滚成功后：原审计置 `status = rolled_back`，**并新增一条**记录（实测形状）：

```json
// mcp.rollback 的返回值
{"rolled_back": 148, "table": "wb_clients", "id": "c_4816da86"}

// 新增的审计记录（注意 tool 是 mcp.rollback，不是原工具名）
{"id": 149, "tool": "mcp.rollback", "method": "rollback", "rollback_of": 148, "status": "success"}
```

> 想找某次回滚对应的原操作，看**新记录的 `rollback_of`**（等于原审计 id）；
> 想找某条审计有没有被回滚过，看它自己的 **`status === "rolled_back"`**。
> 由于回滚记录的 `tool` 是 `mcp.rollback`，**按原工具名过滤 `mcp.audit.list` 是查不到回滚记录的**，需要不带 `tool` 过滤再筛。

| 失败情况 | HTTP | Body |
|---|---|---|
| 审计 id 不存在 | 404 | `{"ok":false,"error":"审计记录不存在"}` |
| 该记录已回滚过 | 400 | `{"ok":false,"error":"该记录已回滚"}` |
| 没有 `mcp.rollback` 权限 | 403 | `{"ok":false,"error":"无此操作权限（需授权：mcp.rollback）"}` |

> **写操作前不需要手动存快照** —— 服务端已经存了。Agent 只要记住 `audit_id`（从 `mcp.audit.list` 拿）就能撤销。

---

## 八、错误码总表

| HTTP | error 文案 | 触发条件 |
|---|---|---|
| 401 | `缺少 MCP Token` | 没带 `Authorization` / `x-mcp-token` |
| 401 | `MCP Token 无效或已停用` | Token 不存在、哈希不匹配、`active=false` |
| 400 | `未知工具 <name>` | 工具名拼错 |
| 200 | `{jsonrpc,id,error:{code:-32601,message:"Method not found: <m>"}}` | 用了本服务未实现的 method（如 `resources/list`）。**按 JSON-RPC 规范回 200 + 错误对象**，不是 4xx —— 客户端最多记一条警告，不会把整条连接判死 |
| 403 | `无此操作权限（需授权：<perm>）` | 第 1/2 关不过 |
| 403 | `该 Token 未授权此工具：<name>` | 第 3 关（scopes）不过 |
| 404 | `记录不存在` | get/update/delete 的 id 不存在 |
| 400 | `no valid fields` | update 的 `fields` 里没有任何合法列 |
| 400 | `items 不能为空` | batch_create 的 items 是空数组 |
| 400 | `缺少 items / ids` | batch_update 没给 items |
| 400 | `ids 不能为空` | batch_delete/move/toggle 没给 ids |
| 400 | `不支持的表，仅允许 wb_clients/wb_settlements/wb_projects/wb_tasks` | data.import 表名非法 |
| 400 | `需提供 csv 文本或 items/rows 数组` | data.import 没给数据 |
| 400 | `解析到 0 行有效数据` | data.import 解析结果为空 |
| 400 | `该记录已回滚` | 重复回滚 |
| 404 | `审计记录不存在` | 回滚的 audit_id 不存在 |

HTTP 层的其他状态（502 等）表示函数或上游异常，重试一次通常可恢复。

---

## 九、调用示例

### 9.1 列任务

```bash
curl -s -X POST https://wb.example.com/mcp \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $WB_MCP_ADMIN" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call",
       "params":{"name":"task.list","arguments":{}}}'
```

### 9.2 新建任务并拿 id

```bash
curl -s -X POST https://wb.example.com/mcp \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $WB_MCP_ADMIN" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call",
       "params":{"name":"task.create","arguments":{
         "fields":{"title":"整理 9 月复盘","project":"p1","owner_id":"u7",
                   "prio":"P1","lane":"todo","due":"9月30日","start_day":26,"end_day":30}}}}'
```

### 9.3 批量把客户导进来（CSV）

```bash
curl -s -X POST https://wb.example.com/mcp \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $WB_MCP_ADMIN" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call",
       "params":{"name":"data.import","arguments":{
         "table":"wb_clients","format":"csv",
         "csv":"name,contact,phone,industry,level,status,owner_id\n示例客户,张三,13800000000,制造业,B,潜在,u4"}}}'
```

### 9.4 查审计 → 回滚

```bash
# 1) 找最近的写操作
curl -s -X POST https://wb.example.com/mcp \
  -H "Content-Type: application/json" -H "Authorization: Bearer $WB_MCP_ADMIN" \
  -d '{"jsonrpc":"2.0","id":4,"method":"tools/call",
       "params":{"name":"mcp.audit.list","arguments":{"tool":"data.import"}}}'

# 2) 撤销那条
curl -s -X POST https://wb.example.com/mcp \
  -H "Content-Type: application/json" -H "Authorization: Bearer $WB_MCP_ADMIN" \
  -d '{"jsonrpc":"2.0","id":5,"method":"tools/call",
       "params":{"name":"mcp.rollback","arguments":{"audit_id":"123"}}}'
```

### 9.5 客户端配置（通用 MCP）

```json
{
  "mcpServers": {
    "project-workbench": {
      "type": "http",
      "url": "https://wb.example.com/mcp",
      "headers": { "Authorization": "Bearer <TOKEN>" }
    }
  }
}
```

---

## 十、给 Agent 的行为建议

1. **先 `initialize` 读 `result.role`**，据此决定能不能用删除/回滚类工具，避免无谓的 403。
2. **优先用批量工具**：`*_batch_*` 一次调用只产生**一条审计记录**，回滚时整批撤销；逐条调用会产生 N 条审计，回滚麻烦。
3. **改之前先 `get`**：服务端虽然在 update 时会自己存 `before_data`，但 Agent 先读一次能避免"改错对象"。
4. **`fields` 白名单外的字段会被静默丢弃**，不报错。写完务必检查返回的 `data` 里字段是否真的落上了。
5. **`task.toggle` 不传 `done` 是取反**，不是设为 true。想明确设值就显式传 `done`。
6. **`lane: null` 会把任务移出看板**，不是"移到第一列"。
7. **`project.create` 必须有 `client_id`**，否则项目会挂在空客户下。
8. **判断成败要同时看 HTTP 状态码和 `body.ok`**，403/404 不返回 `result`。
9. **列表默认上限 500/200 条**，不要假设拿到了全量。
10. **删除类操作不可逆（只能靠回滚）**，执行前建议先把 `audit_id` 记下来。
11. **`mcp.audit.list` 返回的 `before_data` / `after_data` 是 JSON 字符串**，要 `JSON.parse`；空值是字符串 `"null"` 而不是 `null`（见 §7）。
12. **按 `tool` 过滤审计查不到回滚记录**（回滚记录的 `tool` 固定是 `mcp.rollback`）。

---

## 十一、REST 备选接口（浏览器会话，非 MCP）

如果不想用 MCP，也可以用 REST，但**必须带 `wb_session` Cookie**（钉钉登录后由浏览器持有），
**不适合服务端 Agent**（Agent 拿不到 HttpOnly Cookie）。列在这里只为排障对照。

| 方法 路径 | 权限 | 说明 |
|---|---|---|
| `GET /auth/me` | 登录 | 当前用户 |
| `POST /auth/logout` | — | 退出 |
| `GET /auth/dingtalk/oauth` | 公开 | 302 到钉钉授权页 |
| `GET /auth/dingtalk/callback` | 公开 | 钉钉回调（换 token / 匹配 / 绑定） |
| `GET /auth/dingtalk/roster` | 公开 | 绑定候选（读 pending Cookie） |
| `POST /auth/dingtalk/bind` | pending Cookie | 一致性核验后绑定并建会话 |
| `GET /api/bootstrap` | 登录 | 一次拉全量（按权限过滤） |
| `GET/POST /api/users`、`PATCH/DELETE /api/users/:id` | `account.manage` | 账号管理 |
| `GET /api/perm-catalog` | `account.manage` | 权限目录 |
| `GET/POST /api/clients`、`PATCH/DELETE /api/clients/:id` | `clients` / `client.*` | 客户 |
| `GET/POST /api/settlements`、`PATCH/DELETE /api/settlements/:id` | `clients` / `settlement.*` | 结算 |
| `POST /api/projects` | `project.create` | 新建项目 |
| `POST /api/tasks`、`/api/tasks/move`、`/api/tasks/toggle`、`PUT/DELETE /api/tasks/:id` | `task.*` | 任务 |
| `GET/POST /api/events`、`DELETE /api/events/:id` | 登录 / `event.*` | 日程 |
| `POST /api/messages`、`POST /api/track` | 登录 | 留言 / 埋点 |
| `GET /api/admin/stats`、`/api/admin/table/:表名` | `admin` | 后台统计 |
| `GET/POST /api/mcp/tokens`、`PATCH /api/mcp/tokens/:id` | `mcp.token.manage` | Token 管理 |
| `GET /api/mcp/audit` | `mcp.audit.view` | 审计查询 |
| `POST /api/mcp/rollback/:id` | `mcp.rollback` | 回滚 |

统一响应：成功 `{"ok":true,"data":...}`，失败 `{"ok":false,"error":"..."}`。

---

## 十二、当前实例的可用 Token

> 明文在部署机 `deploy/.env.local`。**不要把明文写进任何仓库或文档分发。**

| Token 名 | 角色 | 绑定账号 | 工具范围 | 用途 |
|---|---|---|---|---|
| `部署自检 · 管理员` | admin | u1 月夜 | 不限 | 全量读写、回滚 |
| `部署自检 · 普通成员` | member | u7 桃花 | 不限 | 只读 + 常规增改，用于验证越权拦截 |
| `Admin 协同 Token`（tk1） | admin | 未绑定 | 不限 | 种子数据，**明文未随包提供，不可用** |
| `Member 协同 Token`（tk2） | member | 未绑定 | 不限 | 同上 |

**正式接入前建议**：把 `部署自检 · *` 两个 Token 停用，按用途各建一个（例如"报表机器人"只要 `task.list`+`client.list`），
遵循最小权限。停用：`PATCH /api/mcp/tokens/:id {"active": false}`。
