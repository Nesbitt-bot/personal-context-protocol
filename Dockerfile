ARG NODE_IMAGE=node:20-bookworm-slim
FROM ${NODE_IMAGE} AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

FROM base AS prod-deps
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM base AS builder
ARG APP_VERSION=0.4.19
ENV PCP_VERSION=$APP_VERSION
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM base AS runner
ARG APP_VERSION=0.4.19
ARG GIT_COMMIT=""
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    PCP_VERSION=$APP_VERSION \
    PCP_BUILD_COMMIT=$GIT_COMMIT
LABEL org.opencontainers.image.title="personal-context-protocol" \
      org.opencontainers.image.version=$APP_VERSION \
      org.opencontainers.image.revision=$GIT_COMMIT \
      org.opencontainers.image.description="Scoped AI session recording app"

COPY package.json package-lock.json VERSION ./
COPY scripts/project-version.js scripts/runtime-check.js scripts/deploy-init.js scripts/notification-worker.js ./scripts/
COPY drizzle/030_notifications.sql drizzle/031_connections.sql drizzle/032_notification_history.sql drizzle/033_notification_devices.sql ./drizzle/
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY deploy/jenkins/verify_runtime.js ./deploy/jenkins/verify_runtime.js
# The loopback PCP broker (docker-compose.yml service "broker"), no dependencies.
COPY search ./search
COPY broker/server.js ./broker/server.js

EXPOSE 3000
CMD ["npm", "run", "start"]
