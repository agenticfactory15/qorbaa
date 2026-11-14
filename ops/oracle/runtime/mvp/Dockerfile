# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS check
ARG REVISION
LABEL org.opencontainers.image.revision=$REVISION
WORKDIR /app
# Offline source-adapter tests run in check; Python is not copied into the API runtime.
RUN apt-get update && apt-get install -y --no-install-recommends python3 && rm -rf /var/lib/apt/lists/*
RUN npm install --global pnpm@10.28.0
COPY . .
RUN pnpm install --frozen-lockfile
RUN for p in tokens arabic kinship gedcom; do pnpm --filter @qurba/$p build; done
RUN pnpm --filter @qurba/api build && pnpm --filter @qurba/web build
RUN pnpm typecheck

FROM check AS pack
RUN pnpm --filter @qurba/api deploy --prod --legacy /out/qurba-api
FROM node:22-bookworm-slim AS api
ARG REVISION
LABEL org.opencontainers.image.revision=$REVISION
WORKDIR /app/services/api
COPY --from=pack --chown=node:node /out/qurba-api/ ./
USER node
ENTRYPOINT ["node", "-e", "const fs=require('fs'),{spawn}=require('child_process');process.env.DATABASE_URL='postgresql://qorbaa_pilot:'+encodeURIComponent(fs.readFileSync('/run/secrets/db_password','utf8').trim())+'@'+(process.env.DB_HOST||'db')+':5432/'+(process.env.DB_NAME||'qorbaa_pilot');process.env.NOTES_KEY=fs.readFileSync('/run/secrets/notes_key','utf8').trim();const c=spawn(process.execPath,process.argv.slice(1),{stdio:'inherit',env:process.env});for(const s of ['SIGTERM','SIGINT'])process.on(s,()=>c.kill(s));c.on('error',()=>process.exit(1));c.on('exit',x=>process.exit(x??1));"]
CMD ["dist/main.js"]
FROM caddy:2.11.9-alpine AS web
ARG REVISION
LABEL org.opencontainers.image.revision=$REVISION
COPY --from=check /app/apps/web/dist /srv
FROM check AS browser
USER root
RUN apt-get update && apt-get install -y --no-install-recommends chromium ca-certificates && rm -rf /var/lib/apt/lists/*
RUN npm install --prefix /browser playwright-core@1.63.0
