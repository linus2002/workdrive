# syntax=docker/dockerfile:1
#
# WorkDrive: production image (Coolify-ready).
#   Stage 1 builds the app with Node; stage 2 runs the WorkDrive server (Node 24, no npm packages at runtime), which
#   serves the app and the API on one port (8080) and keeps everything in /app/data.
#   Build locally:  docker build -t workdrive .
#   Run locally:    docker run --rm -p 8080:8080 -v workdrive-data:/app/data -e COOKIE_SECURE=0 -e TRUST_PROXY=0 workdrive
#   Coolify:        Build Pack "Dockerfile", Ports Exposes 8080, a persistent volume on /app/data (see DEPLOY.md),
#                   or Build Pack "Docker Compose" with docker-compose.coolify.yaml (volumes and settings included).

# ---------- 1. Build ----------
FROM node:24-alpine AS build
WORKDIR /app

# Dependencies first, so this layer is cached until package*.json change.
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .

# Set to "true" (Coolify: Build Variable RUN_CHECKS=true) to stop the deploy if lint or the tests fail.
ARG RUN_CHECKS=false
RUN if [ "$RUN_CHECKS" = "true" ]; then npm run lint && npm test; fi

# Server mode only: the app always uses this server (never falls back to the browser-only demo).
ENV VITE_BACKEND=server
RUN npm run build

# ---------- 2. Run ----------
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0 \
    DATA_DIR=/app/data \
    TRUST_PROXY=1 \
    MAX_UPLOAD_MB=1024

# The server uses only Node's built-in modules: it needs the build, its own code and the shared logic in src/.
COPY --chown=node:node package.json ./
COPY --chown=node:node --from=build /app/dist ./dist
COPY --chown=node:node server/app.js server/index.js server/create-admin.js server/restore-backup.js ./server/
COPY --chown=node:node server/lib ./server/lib
COPY --chown=node:node src ./src

# Database and uploaded files. Mount a persistent volume here, or every redeploy starts empty.
# /app/backups is for a second volume (BACKUP_DIR=/app/backups); made here so a new volume belongs to "node".
RUN mkdir -p /app/data /app/backups && chown node:node /app/data /app/backups
VOLUME ["/app/data"]

USER node
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/healthz" || exit 1

# Node runs as PID 1 and stops cleanly on SIGTERM (finishes writes, closes the database).
CMD ["node", "server/index.js"]
