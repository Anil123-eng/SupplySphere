# syntax=docker/dockerfile:1.7
# ---------------------------------------------------------------------------
# SupplySphere API image. Multi-stage build:
#   builder  -> installs dependencies, generates Prisma client, compiles TS
#   runtime  -> minimal image that runs migrations then the API or worker
# ---------------------------------------------------------------------------
FROM node:22-alpine AS builder
WORKDIR /app
RUN apk add --no-cache openssl
COPY package.json package-lock.json ./
COPY services/api/package.json services/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --workspace @supplysphere/api --include-workspace-root
COPY services/api ./services/api
RUN cd services/api && npx prisma generate && npm run build

FROM node:22-alpine AS runtime
WORKDIR /app
RUN apk add --no-cache openssl curl tini
ENV NODE_ENV=production
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/services/api/package.json ./services/api/package.json
COPY --from=builder /app/services/api/dist ./services/api/dist
COPY --from=builder /app/services/api/prisma ./services/api/prisma
COPY --from=builder /app/services/api/openapi.yaml ./services/api/openapi.yaml
COPY --from=builder /app/services/api/docker-entrypoint.sh ./services/api/docker-entrypoint.sh
RUN chmod +x ./services/api/docker-entrypoint.sh && chown -R node:node /app
USER node
WORKDIR /app/services/api
EXPOSE 4000
ENTRYPOINT ["/sbin/tini", "--", "./docker-entrypoint.sh"]
CMD ["node", "dist/server.js"]
