# 项目协同工作台（Project Synergy Workbench）

面向咨询/交付团队的内部协作系统：客户、项目、任务看板、日历、结算、审批、文档，加一层**给 Agent 用的 MCP 接口**（35 个工具，带原子权限、审计与回滚）。

钉钉免登，零 npm 依赖的 Node 服务，部署在阿里云函数计算。

## 架构

```
浏览器
  │ HTTPS
  ▼
wb.<domain>  ──CNAME──▶  <account>.<region>.fc.aliyuncs.com
  │
  ▼
函数计算（单函数统一入口）
  ├─ /api/*  /auth/*  /mcp   ──▶ 内置 Node 服务（server.js 原样运行在 127.0.0.1）
  └─ 其余路径（静态资源）     ──▶ OSS（prefix 可配，带内存缓存）
  │
  ▼
Supabase PostgREST（wb_* 表）
```

单函数收口的原因：前端用 `credentials:'same-origin'` + `HttpOnly; SameSite=Lax` Cookie，静态与接口必须同域；函数计算的自定义域名只能路由到函数，不能直接指 OSS。

## 目录

| 路径 | 说明 |
|---|---|
| `project-workbench/` | 应用本体：`server.js`、前端 `public/`、迁移 `db/`、测试 `tests/` |
| `fc/` | 函数计算适配层（把 Node 服务跑在实例内并转发） |
| `deploy/` | 部署与运维脚本（上传静态、发函数、签证书、绑域名、一串验证脚本） |
| `README_部署与运维.md` | 架构、资源清单、脚本用法、排障、踩过的坑 |
| `使用说明.md` | 给团队成员的使用手册 |
| `MCP接入文档.md` | 35 个 MCP 工具、鉴权收敛、参数语义、审计回滚 |

## 本地运行

```
cd project-workbench
npm start        # 默认 8081，见 .env.example
```

## 部署

见 `README_部署与运维.md`。要点：函数环境变量里注入 Supabase / 钉钉 / 会话密钥；证书走 ACME（HTTP-01 或 DNS-01）；自定义域名必须在函数计算里绑定，否则 `*.fcapp.run` 会强制下载。

## 安全与占位符

公开版本里所有账号、域名、应用 ClientID、Supabase 项目引用都换成了占位符：<ALIYUN_ACCOUNT_ID>、wb.example.com、<DINGTALK_CLIENT_ID>、<SUPABASE_PROJECT_REF>。真正部署时，把这些值填进 deploy/lib/config.mjs 和函数环境变量。

仓库里不含任何 AccessKey、Secret、Token、私钥或数据库密码；.env.local、证书私钥、构建产物都由 .gitignore 排除。

