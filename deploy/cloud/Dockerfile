# 橙果AI云端 API + 管理员后台静态页。
# 构建上下文由 deploy/cloud/build-context.mjs 生成：只含 API 源码、迁移、package.json 与后台构建产物。
FROM node:24-alpine

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    CHENGGUO_ADMIN_STATIC_DIR=/app/admin

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund --registry=https://registry.npmmirror.com && npm cache clean --force
COPY src ./src
COPY migrations ./migrations
COPY admin ./admin

USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/v1/health >/dev/null || exit 1
CMD ["node", "src/server.ts"]
