# 项目协同工作台 (Project Synergy Workbench)

内部多人项目协同平台：**钉钉 OAuth 免登** + **原子化权限（按账号授权）** + **真实数据库读写** + **MCP 协同层（35 工具，含审计与回滚）**。
后端零 npm 依赖（Node 内置模块），前端单页无 CDN 框架。

## 快速开始（自托管）
1. 准备一个 Supabase / PostgREST 数据库。
2. 建表 + 种子：在你的库执行 `db/migration.sql`（幂等）。
   - 或 `node db/gen_seed.js` 重新生成（会**打印一次性 MCP Token 明文**，请保存）。
3. 配置环境变量（复制 `.env.example`）：`SUPABASE_URL`、`SUPABASE_ANON_KEY`、`SESSION_SECRET`、`DINGTALK_CLIENT_ID`、`DINGTALK_CLIENT_SECRET`。
4. 启动：`node server.js`（或 `npm start`，或 `docker build/run`，见 `Dockerfile`）。
5. 钉钉开放平台：把 `<部署域名>/auth/dingtalk/callback` 加入「重定向 URL」白名单，并开通「个人信息读权限」。
6. 管理员（种子：月夜 / 木兰 / 夏花）钉钉扫码登录 → 后台「成员账号」添加其他账号 → 成员扫码并在绑定页选择本人账号。

## 文档
- **人看**：[`docs/使用说明.html`](docs/使用说明.html) —— 能力与使用方法，简单明了。
- **Agent 看**：[`docs/AGENT_HANDOFF.md`](docs/AGENT_HANDOFF.md) —— 环境/配置/数据结构/鉴权/权限模型/MCP 协议/API/部署/测试/安全/扩展 的全量交接文档。

## 目录
```
server.js  package.json  .env.example  Dockerfile
public/    index.html · app.js · mock.js
db/        gen_seed.js · migration.sql
tests/     verify.js · mcp_probe.js
docs/      AGENT_HANDOFF.md · 使用说明.html
```

## 测试
```bash
export WB_BASE=http://localhost:8081 SESSION_SECRET=<与服务端一致>
export WB_MCP_ADMIN=<admin token> WB_MCP_MEMBER=<member token>
node tests/verify.js       # REST + 权限矩阵 + OAuth 入口 + 账号CRUD
node tests/mcp_probe.js    # 35 个 MCP 工具逐一 + 越权 403 + 审计回滚
```

> 安全：`SESSION_SECRET` 必须改随机值；钉钉 `clientSecret` 只经环境变量注入（包内不含真实密钥）；MCP Token 明文仅创建时可见。
