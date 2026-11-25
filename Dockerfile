FROM node:24-bookworm-slim AS base
RUN npm install --global pnpm@12.18.0
WORKDIR /app

FROM base AS build
# better-sqlite3 et node-pty se compilent à l'installation.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --recursive build
RUN pnpm --filter @kanbrigade/server deploy --prod --legacy /out

FROM node:24-bookworm-slim AS runtime
LABEL org.opencontainers.image.licenses="AGPL-3.0-only"
# git et ssh pour cloner, tmux pour le mode synchrone.
# Ni harnais de code ni gh/glab dans l'image : ils s'installent à la demande dans le volume
# (harnais par npm dans /data/harnesses, gh et glab dans /data/tools/bin).
# The preview's Chromium is installed on demand in /data/tools/chromium, but needs these system
# libraries and fonts (about 40 MB). libatomic1: the standalone pnpm binaries that mise installs
# (and recent Node builds) link against libatomic.so.1, which the slim image lacks.
RUN apt-get update \
  && apt-get install -y --no-install-recommends git openssh-client ca-certificates curl tmux \
    libatomic1 \
    libglib2.0-0 libnspr4 libnss3 libatk1.0-0 libatk-bridge2.0-0 libatspi2.0-0 libdbus-1-3 \
    libx11-6 libxcb1 libxcomposite1 libxdamage1 libxext6 libxfixes3 libxrandr2 libxkbcommon0 \
    libgbm1 libexpat1 libasound2 fontconfig fonts-liberation fonts-dejavu-core \
    fonts-noto-color-emoji \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /data/home && chown -R node:node /data
WORKDIR /app
COPY --from=build /out ./
COPY --from=build /app/apps/web/dist ./public
# HOME dans le volume : identifiants des harnais (~/.claude, ~/.codex…), clés SSH, config gh et git.
# Les harnais eux-mêmes vont dans /data/harnesses, gh, glab et mise dans /data/tools/bin, et
# les versions d'outils installées par mise (Node, Python, Java…) dans /data/tools/mise.
# /data/tools/bin dans le PATH : `docker compose exec kanbrigade mise …` les trouve aussi.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATA_DIR=/data \
    HOME=/data/home \
    MISE_DATA_DIR=/data/tools/mise \
    WEB_DIST_DIR=/app/public \
    PATH=/data/tools/bin:/app/node_modules/.bin:$PATH
# Shown on the system page; set by the publish workflow (the last layers: the cache stays valid).
ARG KANBRIGADE_VERSION=dev
ARG KANBRIGADE_COMMIT=
ENV KANBRIGADE_VERSION=$KANBRIGADE_VERSION \
    KANBRIGADE_COMMIT=$KANBRIGADE_COMMIT
VOLUME /data
USER node
EXPOSE 3000
CMD ["node", "dist/index.js"]
