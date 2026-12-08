# syntax=docker/dockerfile:1

FROM node:22-alpine AS deps
WORKDIR /app
# better-sqlite3 is a native addon: on alpine (musl) it is compiled from
# source, so the build stage needs a C/C++ toolchain + python (node-gyp).
RUN apk add --no-cache python3 make g++
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund \
    && node -e "require('better-sqlite3')(':memory:').close()"

FROM node:22-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    COACH_DB_PATH=/data/sport-coach.db
RUN addgroup --gid 1001 nodejs \
    && adduser --uid 1001 --system --ingroup nodejs nextjs \
    && mkdir -p /data/backups /data/uploads \
    && chown -R nextjs:nodejs /data
COPY --from=build --chown=1001:1001 /app/.next/standalone ./
COPY --from=build --chown=1001:1001 /app/.next/static ./.next/static
COPY --from=build --chown=1001:1001 /app/public ./public
# Versioned SQL migrations applied at startup by the homegrown runner.
COPY --from=build --chown=1001:1001 /app/db ./db
# Native SQLite binding (belts and braces: the standalone trace already
# carries it, this guarantees the full compiled package).
COPY --from=deps --chown=1001:1001 /app/node_modules/better-sqlite3 ./node_modules/better-sqlite3
USER nextjs
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "server.js"]
