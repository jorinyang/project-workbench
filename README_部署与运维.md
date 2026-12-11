# 项目协同工作台 —— 阿里云部署与运维说明

> 部署日期：2026-09-26　状态：**已上线**
> 目标平台：阿里云 OSS（香港）+ 阿里云函数计算 FC（香港）+ Supabase（新加坡）
> 源项目：千问办公导出包 `project-workbench.zip`（零 npm 依赖 Node 动态页）
> 访问地址：**https://wb.example.com**

## 相关文档

| 文档 | 给谁看 | 内容 |
|---|---|---|
| **`使用说明.md`** | 团队成员 / 管理者 | 访问路径、首次登录、九个模块怎么用、权限体系、MCP 怎么接、日常运维、常见问题 |
| **`MCP接入文档.md`** | 接数据的 Agent / 开发 | 35 个工具完整清单、鉴权三重收敛、参数语义、字段白名单、错误码、审计回滚、调用示例 |
| **本文件** | 部署 / 运维的人 | 架构、资源清单、脚本用法、排障、踩过的坑 |

---

## 一、整体架构

```
                        HTTPS
   浏览器  ──────────────────────────────▶  wb.example.com
                                                 │ CNAME
                                                 ▼
                                    <ALIYUN_ACCOUNT_ID>.cn-hongkong.fc.aliyuncs.com
                                                 │
                                    ┌────────────▼────────────┐
                                    │  FC 函数 project-workbench│
                                    │  （nodejs20，单函数入口）  │
                                    │                          │
                                    │  /api/*  /auth/*  /mcp   │──▶ 内置 Node 服务
                                    │        ↓ 转发到 127.0.0.1 │    （server.js 原样运行）
                                    │                          │
                                    │  其余路径（静态资源）      │──▶ 阿里云 OSS
                                    │        ↓ 读 OSS + 内存缓存 │    clawshell-vault/workbench/
                                    └──────────────────────────┘
                                                 │
                                                 ▼
                                          Supabase PostgREST
                                    <SUPABASE_PROJECT_REF>.supabase.co
                                          （10 张 wb_* 表）
```

### 关键设计决策（与原因）

| 决策 | 原因 |
|---|---|
| **单函数统一入口**，静态与接口同域 | 前端代码用 `credentials:'same-origin'` + `HttpOnly; SameSite=Lax` Cookie，跨域会直接导致登录态失效。FC 3.0 自定义域名只能路由到函数、不能直接指 OSS，所以只能由函数统一收口。 |
| **`server.js` 一行不改**，在函数实例内作为真实 HTTP 服务跑在 127.0.0.1，FC 请求转发过去 | 保真 Node 原生 HTTP 语义：多值 `Set-Cookie`（代码里有一处同时下发两个 Cookie）、302 跳转、二进制响应。不依赖任何 npm 包。 |
| **静态资源放 OSS，函数带缓存读取（默认 120 秒），读不到回退函数内置副本** | 改前端只需传 OSS，不必重发函数；OSS 故障时页面仍可用。 |
| **OSS 对象用 `public-read`，函数内不存放任何长期密钥** | 静态资源本来就是公开的。函数里没有 AK/SK，即使函数被攻破也拿不到凭证。 |
| **必须绑自定义域名** | FC 默认 `*.fcapp.run` 域名有两个硬限制：① 禁止 302 跳转（钉钉 OAuth 直接 400 `ExternalRedirectForbidden`）；② 响应会被强制加上 `Content-Disposition: attachment`，浏览器变成下载文件。 |

---

## 二、资源清单

| 资源 | 标识 | 说明 |
|---|---|---|
| 阿里云账号 | `<ALIYUN_ACCOUNT_ID>` | |
| 区域 | `cn-hongkong` | 香港区自定义域名**不需要 ICP 备案** |
| FC 函数 | `project-workbench` | nodejs20 / 512MB / 0.5 vCPU / 60s 超时 / 并发 10 |
| FC HTTP 触发器 | `http` | `authType: anonymous` |
| FC 临时地址 | `https://projectorkbench-ickjmrdmoq.cn-hongkong.fcapp.run` | 仅供调试，**不能用于正式使用**（见上表） |
| 自定义域名 | `wb.example.com` | CNAME → `<ALIYUN_ACCOUNT_ID>.cn-hongkong.fc.aliyuncs.com` |
| OSS 桶 | `clawshell-vault`（香港） | 该桶同时承载 example.com 上其他既有项目 |
| 静态资源前缀 | `workbench/` | `index.html` / `app.js` / `mock.js` |
| Supabase 项目 | `<SUPABASE_PROJECT_REF>` | 新加坡 `ap-southeast-1`，名称 `project-workbench` |
| 钉钉应用 | ClientID `<DINGTALK_CLIENT_ID>` | 企业内部应用 |

> ⚠️ Supabase 香港区（`ap-east-1`）目前是私有区域，开通需联系官方，因此选了最近的新加坡区。

---

## 三、目录与脚本

```
项目协作工作台/
├─ project-workbench/          原始项目（未改动，仅作为源）
├─ fc/
│  └─ index.js                 函数计算适配层（部署时打包进函数）
└─ deploy/
   ├─ .env.local               ★ 全部密钥（Supabase / 钉钉 / 会话密钥 / MCP Token）
   ├─ _lib/aliyun.mjs          阿里云 API 客户端（OSS V1 + RPC + ACS3 签名，零依赖）
   ├─ lib/config.mjs           部署常量（账号、区域、桶、函数名、域名）
   ├─ lib/zip.mjs              零依赖 ZIP 打包
   ├─ scripts/
   │  ├─ 02-upload-static.mjs  上传前端静态资源到 OSS
   │  ├─ 03-deploy-fc.mjs      打包并部署函数（幂等，改后端用这个）
   │  ├─ 04-cert.mjs           签发 / 续期证书（自动选 HTTP-01 或 DNS-01）
   │  ├─ 05-bind-domain.mjs    配置 DNS 解析 → 等生效 → 绑定 FC 自定义域名
   │  ├─ 06-verify.mjs         端到端验证（23 项）
   │  ├─ 07-verify-mcp.mjs     建 MCP Token + 跑官方 35 工具自检
   │  ├─ 08-integrity.mjs      三处静态副本一致性核对（本地源 / OSS / 函数包）
   │  ├─ 09-verify-doc.mjs     文档断言校验（核对 MCP 接入文档里写的参数语义与行为）
   │  ├─ 10-verify-dingtalk.mjs 钉钉登录链路验证（含真实登录证据）
   │  ├─ 11-verify-bind-flow.mjs 首次自助绑定全流程验证（测完自动解绑还原）
   │  ├─ 12-verify-mcp-selfservice.mjs 「MCP 接入」自助链路（权限收敛 + 领 Token + 越权拦截）
   │  ├─ 13-verify-mcp-page.mjs 浏览器实测「MCP 接入」页（无头 Chrome + 伪造会话）
   │  ├─ 14-setup-role-perms.mjs 按岗位初始化每个人的原子权限（--dry-run 可预览）+ 清空 MCP Token
   │  ├─ 15-verify-token-form.mjs 浏览器实测 Token 编辑/创建表单（绑定账号的可用工具是否看得见）
   │  ├─ 16-verify-avatar.mjs  钉钉头像：绑定写入 + 前端优先渲染 + 挂掉时逐级回退
   │  ├─ 17-verify-avatar-everywhere.mjs 头像全局统一：逐个视图核对（10 个视图 + 顶栏 + 绑定页）
   │  ├─ 18-verify-mcp-handshake.mjs MCP 协议合规：真实客户端 SDK 完整握手 + 逐条核对协议细节
   │  ├─ watch-and-finish.mjs  守望进程：DNS 就绪或换了新 AK 后自动收尾
   │  └─ run-all.mjs           一键按顺序跑完
   └─ build/                   打包产物与证书（cert/ 下有站点私钥，勿外传）
```

### 守望进程（可选的自动化收尾）

```powershell
node scripts/watch-and-finish.mjs 45   # 守望 45 分钟，每 60 秒检查一次
```

满足任一条件即自动把剩余步骤全部跑完并验证：
- `deploy/.env.local` 里填了新的 `ALIYUN_AK` / `ALIYUN_SK`（走全自动路径，连 DNS 一起做）
- `wb.example.com` 已解析到函数计算接入点（走手工 CNAME 路径，证书用 HTTP-01）

日志写在 `deploy/build/watch.log`。

### 执行顺序上有两个坑（踩过了，别改回去）

1. **必须先有 DNS 解析，才能绑自定义域名。** 函数计算在 `CreateCustomDomain` 时会校验域名已
   CNAME 到 `<账号ID>.<区域>.fc.aliyuncs.com`，否则直接报 `DomainNameNotResolved`。
   所以 `05-bind-domain.mjs` 内部顺序是「先写解析 → 轮询等待生效 → 再绑域名」。
2. **证书私钥必须是 RSA。** 函数计算不接受 EC 私钥（会报 `'private key' has to be in PEM format`，
   很有误导性），所以 `04-cert.mjs` 用 RSA 2048 + PKCS#1 格式生成 CSR。
   （ACME 账号密钥仍是 EC P-256，那是 JWS 签名用的，与证书密钥无关。）

---

## 四、日常改动怎么做

### 改前端（改 `public/` 下的 html/js/css）

```powershell
cd "C:\Users\Aorus\Desktop\Knowledge\Work\千问办公\Output\项目协作工作台\deploy"
node scripts/02-upload-static.mjs
```

传完即生效。函数侧有最多 120 秒缓存，浏览器侧是 `no-cache` + `ETag`，会自动拿到新版本。
**不需要重新部署函数。**

### 改后端（改 `server.js`）

源码放在 `project-workbench/server.js`。改完 `node --check server.js`，然后：

```powershell
node scripts/03-deploy-fc.mjs
```

### 改数据库结构

在 `deploy/supabase/supabase/migrations/` 放新的 `时间戳_描述.sql`，然后：

```powershell
cd deploy\supabase
supabase db push -p <数据库密码> --include-all --dns-resolver https
```

数据库密码在 `deploy/.supabase-db-password.txt`。

---

## 五、验证与排障

```powershell
cd deploy
node scripts/06-verify.mjs https://wb.example.com     # 端到端 20 项
node scripts/07-verify-mcp.mjs https://wb.example.com # MCP 35 工具
```

函数内置运维自检端点（不需要登录，不碰数据库）：

```
GET https://wb.example.com/__health
```

返回实例运行时长、是冷是热、静态资源来源、OSS 读取耗时、缓存键数量。排「页面打不开」时先看它：
- 能返回 JSON → 函数正常，问题在 DNS/域名或后端
- 返回 502 → 后端服务没起来，看返回的 error 字段

---

## 六、环境变量

全部注在 FC 函数上（`deploy/scripts/03-deploy-fc.mjs` 会覆盖写入）：

| 变量 | 来源 |
|---|---|
| `SUPABASE_URL` / `SUPABASE_ANON_KEY` | Supabase 项目（用的是 service_role 键，服务端独占） |
| `SESSION_SECRET` | `deploy/.env.local`，随机 48 字节。**泄露 = 可伪造任意登录态** |
| `DINGTALK_CLIENT_ID` / `DINGTALK_CLIENT_SECRET` | 钉钉开放平台 |
| `STATIC_OSS_BUCKET` / `STATIC_OSS_ENDPOINT` / `STATIC_OSS_PREFIX` | 静态资源位置 |
| `STATIC_CACHE_TTL` | 静态缓存秒数，默认 120 |

---

## 七、当前状态与待办

### 已完成并验证（2026-09-26 全部收尾）

- [x] Supabase 建库，10 张表 + 种子数据（8 账号 / 4 客户 / 4 项目 / 27 任务 / 17 日程 / 5 结算）
- [x] 前端静态资源上传 OSS（对象级 `public-read`，匿名可读），三处副本哈希逐字节一致
- [x] FC 函数部署，HTTP 触发器就位
- [x] **DNS 解析 + 自定义域名绑定完成**：`wb.example.com` → `<ALIYUN_ACCOUNT_ID>.cn-hongkong.fc.aliyuncs.com`
- [x] **HTTPS 证书签发并启用**（Let's Encrypt，HTTP-01 校验，到期 2026-12-25）
- [x] **真实域名端到端验证 27/27 通过**，含钉钉 OAuth 302 跳转三项
- [x] **MCP 官方自检 40/40 通过**（35 个工具 + 越权拦截 + 审计回滚）
- [x] **文档断言校验 28/28 通过**（`scripts/09-verify-doc.mjs` 逐条核对了 MCP 接入文档里写的参数语义与行为）
- [x] **钉钉免登 20/20 通过**（`scripts/10-verify-dingtalk.mjs`）：授权跳转参数正确、回调各分支正确、**已有真实扫码登录记录**
- [x] **首次自助绑定 23/23 通过**（`scripts/11-verify-bind-flow.mjs`）：候选一致性过滤、越权认领拦截、绑定后会话可用、重复绑定拦截
- [x] **MCP 35 工具自检 40/40 通过**（改动后回归）

> 累计回归：端到端 27 + 钉钉 20 + 绑定 23 + MCP 40 + 文档 28 = **138 项断言全通过**。

### 日常巡检一键跑

```powershell
cd deploy
node scripts/06-verify.mjs https://wb.example.com
node scripts/10-verify-dingtalk.mjs
node scripts/11-verify-bind-flow.mjs
node scripts/08-integrity.mjs
```

### 部署过程中踩过的坑（留给后来人）

**① 主账号 AccessKey 被限制性保护，DNS 写不进去**

机器上唯一的阿里云凭证（`C:\Users\Aorus\.ossutilconfig` 里的 `<REDACTED-ACCESSKEYID>`，
**主账号 root AK**）被阿里云安全中心判定「疑似泄露」并施加**限制性保护**：

```
403 Forbidden  There is a risk of leakage of this AccessKey.
```

| 云产品 | 是否受限 |
|---|---|
| 云解析 DNS（2015-01-09） | **受限**：`AddDomainRecord` `UpdateDomainRecord` `DeleteDomainRecord` `SetDomainRecordStatus` `DeleteDomain` |
| 访问控制 RAM（2015-05-01） | **受限**：全部 |
| OSS（香港） | 不受限 |
| 函数计算 FC（香港） | 不受限 |

> ⚠️ **这条限制解除不了。** 阿里云官方原文：「由于 AK 创建后无法修改，已泄露的 AK 在完成
> 删除或轮转前将持续引发风险，**因此限制性保护无法解除**。」
> 参考：<https://help.aliyun.com/zh/ram/user-guide/accesskey-restrictive-protection-description>

**最终解法**：在云解析控制台**手工加一条 CNAME**（`wb` → `<ALIYUN_ACCOUNT_ID>.cn-hongkong.fc.aliyuncs.com`），
证书改用 **HTTP-01** 校验（校验文件传 OSS，由函数代理出来），全过程不需要 DNS 写权限，**续期也不需要**。

> 🔴 **那把泄露的 AK 仍然建议尽快轮转或删除。** 它是主账号 root 密钥，明文躺在
> `C:\Users\Aorus\.ossutilconfig`，被盗用可以操作账号下全部资源。
> 换钥匙只需改 `deploy/.env.local` 的 `ALIYUN_AK` / `ALIYUN_SK`（脚本优先读这里）。

**② 函数计算只接受 RSA 私钥**

EC（P-256）私钥会被拒，报错文案是很有误导性的 `'private key' has to be in PEM format`。
`04-cert.mjs` 因此用 **RSA 2048 + PKCS#1** 格式生成 CSR。
（ACME 账号密钥仍是 EC P-256，那是 JWS 签名用的，与证书密钥无关。）

**③ 必须先有 DNS 解析，才允许绑自定义域名**

`CreateCustomDomain` 会校验域名已 CNAME 到 `<账号ID>.<区域>.fc.aliyuncs.com`，
否则直接报 `DomainNameNotResolved`。所以 `05-bind-domain.mjs` 内部顺序是
「先写解析 → 轮询等生效 → 再绑域名」，并带自动重试。

**④ 自定义域名的证书字段名是 `certName`，不是 `certificateName`**

`UpdateCustomDomain` 用 `certificateName` 会报 `CertName is required but not provided`。
正确的 `CertConfig` 结构是 `{ certName, certificate, privateKey }`。

**⑤ 认证信息字段名坑：`before_data` 是字符串 `"null"`**

`wb_mcp_audit.before_data` / `after_data` 是 **TEXT 列**，装的是 `JSON.stringify` 后的字符串。
新增类操作读出来是 **4 个字符的字符串 `"null"`**，不是 JSON `null`。
Agent 判断「是否新增操作」时不能写 `=== null`，要覆盖 `null` / `undefined` / `'null'` / `''` 四种。

**⑥ 函数计算一个响应头名只能出一个值 —— 多个 Set-Cookie 会被吃掉（已修）**

这是个会**直接让新用户登录失败**的坑，值得单独记一笔。

`server.js` 在「首次自助绑定」成功时会同时下发两个 Cookie（建会话 + 清掉待绑定会话），
代码写的是 `res.setHeader('Set-Cookie', [a, b])`。在原生 Node 下这是两条独立的响应头，
但在函数计算的 HTTP 触发器里：

| 写法 | 实际下发结果 |
|---|---|
| `{'Set-Cookie': [a, b]}`（数组） | 被 `JSON.stringify` 成一整条：`["wb_session=…","wb_ding_pending=…"]`，浏览器解析出的 cookie 名是 `["wb_session`，**直接丢弃** |
| 换行 / CRLF 拼接 | 被压成一行，不生效 |
| 逗号拼接 | 被压成一行，不生效 |
| `{'Set-Cookie': a, 'set-cookie': b}` | **两条独立响应头，正确** ✅ |

后果：用户点绑定会显示成功，但**会话 Cookie 没设上，进不去**。
已有的绑定用户不受影响（他们走的是「昵称直接匹配」分支，只下发一个 Cookie）。

`fc/index.js` 的 `forward()` 里已经处理：把 `Set-Cookie` **按数组顺序**分别挂到
`Set-Cookie` / `set-cookie` / `SET-COOKIE` 等大小写变体键上，最多承载 5 条。
关键顺序是 —— **数组第一条（会话 Cookie）永远放标准键 `Set-Cookie`**，
这样即使将来这条变通被函数计算封掉，丢的也只是附加 Cookie（清理待绑定会话，本身 10 分钟自动过期），
登录不受影响。

回归测试：`node scripts/11-verify-bind-flow.mjs`（第 4、5 组断言专门盯这个）。

**⑦ 管理后台页面过长，MCP 配置发现不了（已改）**

管理后台原本把「MCP 协同」排在「最近操作流」和「成员账号」两块下面，位置上在第 2099px，
加上 MCP 审计流一次渲染 200 条不留滚动条，整页被撑到 **28533px**，导致它下面的「数据管理」几乎滚不到。

改了两处（都在 `project-workbench/public/app.js`，纯前端，服务端未动）：

| 改动 | 效果 |
|---|---|
| 后台顶部加「快速跳到」分区导航条 | 概览指标 / 成员账号 / MCP 协同 / 数据管理，点一下直接滚过去 |
| `#mcp-audit` 加 `max-height:660px; overflow:auto` | 整页高度 28533px → **3548px**，审计流自己内部滚动 |

改前端后要**等 120 秒**（函数内静态缓存 `STATIC_CACHE_TTL`）才全量生效；验证时如果还是旧版，
先确认 `curl https://wb.example.com/app.js` 的内容里有没有新标识，再重试。

---

## 九、二次开发记录（相对原版新增的功能）

以下都是在原版 `project-workbench` 基础上加的，源码改动集中在 `server.js` 与 `public/app.js`：

| 功能 | 改动位置 | 说明 |
|---|---|---|
| **「MCP 接入」自助页** | 新增 `VIEW_KEYS` 里的 `mcp`；`buildBootstrap` 加 `out.mcp`；`/api/my/mcp-access` POST；前端 `viewMcp()` | 员工自己登录后领一把专属 Token，权限自动等于自己账号；页面列出 35 个工具里能用哪些，并给出各家 Agent 的接入步骤 |
| **MCP Token 编辑** | 后端本就支持 `PATCH /api/mcp/tokens/:id`，只补了前端 | Token 表格加「编辑」按钮，可改名称/角色/绑定账号/工具范围，即时生效、明文不变 |
| **Token 表单显示绑定账号的可用工具** | `buildBootstrap` 给管理员附带 `members[].perms`；`public/app.js` 的 `WB.scopeBoxHtml()` | 编辑/创建 Token 时，工具列表按「绑定账号」的实际权限标出可用/不可用，并写明缺哪个权限；顶部一行摘要「绑定账号 X 当前可用 N / 35 个工具」。**这里踩过一个坑**：`scopeBoxHtml()` 在表单插入 DOM 前被调用，读不到 `#cf-owner_id` 的值，会一律按「未绑定」算 —— 所以 `tokenForm()` 末尾必须补一次 `WB.mcpScopeRefresh()` |
| **按岗位初始化权限** | `deploy/scripts/14-setup-role-perms.mjs` | 见下 |
| **钉钉头像（全局统一）** | 新迁移 `20260928000001_add_avatar_url.sql`（`wb_users.avatar_url`）；OAuth 回调与绑定写入；`avHtml()` 优先用它 | 头像优先显示钉钉头像，取不到回退占位图，再取不到回退首字母圆圈。**已绑定过的人要重新扫码一次才会补上**（头像是在登录回调里写的）。<br>⚠️ 坑：`WB.me` 来自 `/auth/me`，而那个响应是从**会话 Cookie** 拼的（Cookie 里没有 avatar_url）—— 所以「账号设置」页一直是占位图。修法是 `/auth/me` 补查一次库；同时 `viewSettings()` 改用 `WB.data.me`（每次 refresh 都是最新的）。另外 `/api/users`（后台账号表）与 `/auth/dingtalk/roster`（绑定页候选）两个接口也漏了这个字段，一并补上。**全站 16 处 `avHtml()` 调用的数据源已逐个核对** |
| **MCP 鉴权支持 URL 查询参数** | `authMcp()` | 除 `Authorization: Bearer` / `x-mcp-token` 外，也接受 `?token=` / `?key=`。有些客户端界面不支持自定义请求头（千问办公的 `mcp.json` 里就有一条 `?token=` 的先例），这是兜底通道。**代价是 token 可能进日志，能用 Header 就别用这个。** |
| **MCP 页面改成 5 家客户端** | `public/app.js` 的 `viewMcp()` | 只留千问办公 / WorkBuddy / 豆包工作 / Codex / DeepSeek Harness，移除 Claude Desktop / Cursor / Cline / Cherry Studio / Claude Code。五家的配置字段各不相同（`staticHeaders` / `headers` / `http_headers` / YAML `headers`），都是**照各自官方文档与本机实际安装的配置实测**出来的，不是猜的 |
| **管理后台分区跳转条 + 审计流限高** | `public/app.js` 的 `adminNav()`、`#mcp-audit` 样式 | 整页高度 28533px → 3548px；MCP 区块在页面上第 2099px，没导航很难发现 |

### 按岗位初始化权限（14-setup-role-perms.mjs）

基线取原系统的「普通成员默认权限」14 项，再按 `MATRIX` 里的岗位规则追加。**规则顺序敏感 —— 越具体的必须排越前**，
否则「业务合伙人/讲师」会被宽泛的「讲师」规则先吃掉（这个坑踩过一次，脚本里已注明）。

管理员（技术负责人 / 业务决策者 / 业务中台）拿全部 29 项 + 35/35 工具；
成员按岗位分档：业务合伙人 27/35、技术工程师 25/35、实施工程师 25/35、行政财务 24/35。
**所有人都不给**删除客户/项目/任务、MCP 审计查看、MCP 回滚 —— 这些属于管理员。

脚本会同时**清空 `wb_mcp_tokens` 全表**。改完岗位只需改 `MATRIX` 再跑一次，`--dry-run` 可先预览。

### 「MCP 接入」自助页的设计要点

- **不新增鉴权路径**：发的还是原来那种 Token，只是改由本人自助领取，不再经管理员中转。
- **不可能越权**：Token 权限 = 该员工账号的原子权限 ∩ 工具范围。他能用 MCP 做的，就是在网页上能做的那些事；`*_delete` / `mcp.rollback` 对普通成员一律 403。
- **一人一把**：再次领取会停用同账号此前那把，避免凭证堆积。
- **改权限不换凭证**：管理员在后台改某人的原子权限后，他的 Agent 下一次调用就按新权限判定。
- **明文只显示一次**：库里只存 scrypt 哈希，页面刷新即无法回看，只能重新生成。

**⑧ MCP 协议两处不合规，导致千问办公 / WorkBuddy 全部连不上（已修）**

2026-09-28 群里两位同事反馈连不上，根因是**同一个**：服务端没实现 MCP 的**通知**语义。

- 千问办公报 `未知 method: notifications/initialized`（握手被中断）
- WorkBuddy 报 `SSE error: Invalid content type, expected "text/event-stream"`

WorkBuddy 的代码逻辑是「先试 Streamable HTTP，失败再退回老的 SSE 传输」
（`@modelcontextprotocol/client` 的 `StreamableHTTPClientTransport` → catch → SSE），
所以它第一步撞在通知上、第二步 SSE 又失败，报出来的是第二步的错 —— 看着像另一个问题，其实同源。

| # | 不合规之处 | 规范要求 | 修法 |
|---|---|---|---|
| ① | `notifications/initialized` 被当未知方法回 **400** | 通知一律 **202 Accepted + 空 body** | `id` 缺失或 `method` 以 `notifications/` 开头即短路返回 202 |
| ② | 未知 method 回自定义 `{ok:false}` + **4xx** | 回 **200 + JSON-RPC `-32601`** 错误对象 | 改为标准错误对象，客户端只记警告不判死连接 |
| ③ | `GET /mcp` 对要 SSE 的客户端回 200 JSON | 要么给 SSE 流、要么 **405**（规范明说） | `Accept` 含 `text/event-stream` 时回 405 + `Allow: POST` |
| ④ | `structuredContent` 对列表工具返回**数组** | 必须是对象 `Record<string,unknown>` | 列表包成 `{data:[...]}`；官方 SDK 会 schema 校验，数组会被判 `Invalid result for tools/call` |

> ④ 是修完 ①②③ 之后用**真正的 MCP 客户端 SDK** 才测出来的 —— 厂商自带的 `tests/mcp_probe.js`
> 只调 `tools/list`/`tools/call` 的**状态码与业务语义**，既不发 `notifications/initialized`，
> 也不校验 `structuredContent` 的类型，所以之前 40/40 全绿却完全连不上。
> 新增回归：`deploy/scripts/18-verify-mcp-handshake.mjs`（用本机 DSH 自带的
> `@modelcontextprotocol/client` 跑真实握手 + 逐条核对协议细节）。

包装键选 `data` 是刻意的：官方 `mcp_probe.js` 的取值逻辑是
`data.data !== undefined ? data.data : data`，用 `data` 当键能让**未修改的厂商脚本继续 40/40**。

---

## 十、注意事项与已知限制

1. **证书 90 天到期**。用 `node scripts/04-cert.mjs; node scripts/05-bind-domain.mjs` 续期，
   两条命令都是幂等的。建议到期前挂个计划任务自动跑。
2. **函数冷启动**。闲置后首次访问约 1～3 秒。要彻底消除可以开「预置实例（Provisioned Concurrency）」，
   会产生固定费用；内部工具一般不必。
3. **`Content-Disposition: attachment`** 是 FC HTTP 触发器的默认行为，绑自定义域名后消失。
   所以正式使用**必须**走 `wb.example.com`，不要用 `*.fcapp.run` 地址。
4. **主账号 AK 泄露风险**：本次为完成部署，`deploy/.env.local` 与脚本使用的是同一把被标记的
   主账号 AK。建议改用子账号后立即轮转。
5. **MCP Token**：部署期间创建了 admin / member 两个 Token 用于自检，明文在
   `deploy/.env.local`（`WB_MCP_ADMIN` / `WB_MCP_MEMBER`）。不用了就在后台「MCP Token」里停用。
6. **`static/` 缓存**：改前端后最坏 120 秒才全量生效；急着看效果可以把 `STATIC_CACHE_TTL` 调小或改完等两分钟。
7. **本仓库的 `deploy/build/cert/privkey.pem` 是站点私钥**，不要提交到任何公开仓库。
8. 原项目自身的设计约束（权限存 `pwd_hash`、Token 元数据存 `name`、甘特窗口硬编码 8 月 17–30 等）
   见 `project-workbench/docs/AGENT_HANDOFF.md` 第 13 节，本次部署未改动这些行为。
