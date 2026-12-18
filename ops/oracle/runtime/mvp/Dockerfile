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
RUN pnpm --filter @qurba/api build
# PostHog's project key for the web bundle (D-098) comes from the server's private store as a BuildKit secret: never an
# ARG, a layer, the image history or Git. WEB_ANALYTICS is only "off" or a short hash, so a new key rebuilds the bundle.
# Without the secret PostHog is not in the bundle at all.
ARG WEB_ANALYTICS=off
# The commit SHA is the release on web error reports (D-300); it is public information about the build.
RUN --mount=type=secret,id=posthog_web,required=false sh -ec 'export VITE_QURBA_RELEASE="${REVISION:-dev}"; echo "web analytics: ${WEB_ANALYTICS%%-*}"; if [ -f /run/secrets/posthog_web ]; then VITE_POSTHOG_KEY="$(sed -n "s/^VITE_POSTHOG_KEY=\(phc_[A-Za-z0-9]*\)$/\1/p" /run/secrets/posthog_web)"; VITE_POSTHOG_HOST="$(sed -n "s#^VITE_POSTHOG_HOST=\(https://[a-z0-9.-]*\)\$#\1#p" /run/secrets/posthog_web)"; [ -n "$VITE_POSTHOG_KEY" ] && [ -n "$VITE_POSTHOG_HOST" ] || { echo "posthog_web secret is malformed" >&2; exit 1; }; export VITE_POSTHOG_KEY VITE_POSTHOG_HOST; fi; exec pnpm --filter @qurba/web build'
RUN pnpm typecheck

FROM check AS pack
RUN pnpm --filter @qurba/api deploy --prod --legacy /out/qurba-api
FROM node:22-bookworm-slim AS api
ARG REVISION
LABEL org.opencontainers.image.revision=$REVISION
WORKDIR /app/services/api
# The release on every API log and error record (D-300).
ENV QURBA_RELEASE=$REVISION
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

FROM python:3.12-slim AS extracttree
ARG REVISION
LABEL org.opencontainers.image.revision=$REVISION
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1
RUN apt-get update && apt-get install -y --no-install-recommends libglib2.0-0 libgomp1 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY services/extracttree/requirements.txt ./requirements.txt
RUN pip install -r requirements.txt
COPY services/extracttree/src ./src
COPY services/extracttree/qorbaa_v11_eval ./qorbaa_v11_eval
COPY services/extracttree/prefetch_models.py ./prefetch_models.py
RUN python3 prefetch_models.py
RUN mkdir -p /app/outputs
EXPOSE 8085
CMD ["uvicorn", "src.arabic_tree.webapp:app", "--host", "0.0.0.0", "--port", "8085", "--workers", "1"]
