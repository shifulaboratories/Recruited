# The self-hosting image: published to ghcr.io/shifulaboratories/recruited by
# .github/workflows/image.yml, and what docker-compose.yml runs.
#
# It lives in docker/, not the repo root, for the reason Hired's does: Railway
# auto-detects a root Dockerfile and prefers it to railway.json's builder.
# Railway builds with Nixpacks from railway.json; this image is for compose
# and any host that runs containers.
#
# Same rules in and out of Docker: DATABASE_URL is the only setting,
# migrations run on start, and a fresh instance opens /setup, which asks for a
# one-time code printed to the log.
#
# Two stages. The first installs everything and builds Next's standalone
# server; the second keeps only that server, its static files, the Prisma
# client and engines, the migrations and the Prisma CLI that applies them.
# That is a few hundred MB instead of over a gigabyte, and it runs as the
# unprivileged `node` user.

# The base can be swapped for a mirror when Docker Hub rate-limits a build:
#   docker build --build-arg NODE_IMAGE=mirror.gcr.io/library/node:22-bookworm-slim …
ARG NODE_IMAGE=node:22-bookworm-slim

FROM ${NODE_IMAGE} AS base
# openssl and ca-certificates: TLS to a hosted Postgres.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

FROM base AS build
# Dependencies first, so a source-only change doesn't reinstall them. prisma/
# comes along because postinstall runs `prisma generate`, which needs the schema.
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
RUN npm ci
COPY . .
# STANDALONE switches next.config.ts to output: "standalone" for this build
# only; Railway and `npm start` keep the ordinary server.
RUN STANDALONE=1 npm run build
# The Prisma CLI, on its own, at the version the app was built with, so the
# runtime can apply migrations without the whole dependency tree.
RUN mkdir -p /opt/prisma \
 && cd /opt/prisma \
 && npm init -y >/dev/null \
 && npm install --omit=dev "prisma@$(node -p "require('/app/node_modules/prisma/package.json').version")" \
 && npm cache clean --force

FROM base AS runtime
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/prisma ./prisma
COPY --from=build --chown=node:node /app/prisma.config.ts ./prisma.config.ts
# The generated client is loaded by path at runtime, which Next's file tracing can miss.
COPY --from=build --chown=node:node /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build --chown=node:node /app/node_modules/@prisma/client ./node_modules/@prisma/client
COPY --from=build --chown=node:node /opt/prisma /opt/prisma
# prisma.config.ts imports "prisma/config", resolved from /app: point it at the CLI's copy.
RUN ln -s /opt/prisma/node_modules/prisma /app/node_modules/prisma
USER node
EXPOSE 3000
# The image ships no curl; Node 22 has fetch. /api/health asks the database.
HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Uploaded files live in Postgres, so the container keeps nothing on disk.
CMD ["sh", "-c", "/opt/prisma/node_modules/.bin/prisma migrate deploy --schema prisma/schema.prisma && exec node server.js"]
