FROM node:24-bookworm-slim AS base
RUN npm install --global pnpm@11.1.2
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
# git et ssh pour cloner, tmux pour le mode synchrone.
# Ni harnais de code ni gh/glab dans l'image : ils s'installent à la demande dans le volume
# (harnais par npm dans /data/harnesses, gh et glab dans /data/tools/bin).
RUN apt-get update \
  && apt-get install -y --no-install-recommends git openssh-client ca-certificates curl tmux \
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
VOLUME /data
USER node
EXPOSE 3000
CMD ["node", "dist/index.js"]
