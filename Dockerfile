# Container for Coolify or any Docker host. Steps: docs/deploy-coolify.md
FROM node:26-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=dev
COPY client ./client
RUN npm run build

FROM node:26-slim
WORKDIR /app
# TZ: attendance and payroll use the server's own date and time.
# TRUST_PROXY: the platform's HTTPS proxy is the one hop in front.
ENV NODE_ENV=production \
    TZ=Asia/Kolkata \
    PORT=4000 \
    TRUST_PROXY=1 \
    DB_PATH=/data/officeregister.db
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY scripts ./scripts
COPY --from=build /app/client/dist ./client/dist
# Everything worth keeping is in /data. Mount a volume there, or a redeploy erases it.
RUN install -d -o node -g node -m 700 /data
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:4000/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server/index.mjs"]
