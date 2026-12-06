FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production

# Workspace manifests first so dependency install caches well.
COPY package.json package-lock.json ./
COPY packages/protocol/package.json ./packages/protocol/
COPY apps/gateway/package.json ./apps/gateway/
COPY apps/agent/package.json ./apps/agent/

RUN npm ci --omit=dev --workspace @devshare/gateway --include-workspace-root

COPY packages/protocol ./packages/protocol
COPY apps/gateway ./apps/gateway

EXPOSE 8080
ENV PORT=8080 HOST=0.0.0.0

HEALTHCHECK --interval=30s --timeout=3s \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

CMD ["node", "apps/gateway/src/server.js"]
