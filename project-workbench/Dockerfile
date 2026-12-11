# 项目协同工作台 —— 零依赖 Node 动态页
FROM node:22-alpine
WORKDIR /app

# 无 npm 依赖，无需 install
COPY package.json ./
COPY server.js ./
COPY public ./public

ENV PORT=8081 HOST=0.0.0.0
EXPOSE 8081

# 运行时通过 --env-file / -e 注入：
#   SUPABASE_URL, SUPABASE_ANON_KEY, SESSION_SECRET,
#   DINGTALK_CLIENT_ID, DINGTALK_CLIENT_SECRET
CMD ["node", "server.js"]
