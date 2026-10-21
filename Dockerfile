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
# git et ssh pour cloner, tmux pour le mode synchrone, gh pour que les agents ouvrent les PR.
# Aucun harnais de code dans l'image : ils s'installent à la demande (npm) dans le volume.
RUN apt-get update \
  && apt-get install -y --no-install-recommends git openssh-client ca-certificates curl tmux \
  && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
    -o /usr/share/keyrings/githubcli-archive-keyring.gpg \
  && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
    > /etc/apt/sources.list.d/github-cli.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends gh \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /data/home && chown -R node:node /data
WORKDIR /app
COPY --from=build /out ./
COPY --from=build /app/apps/web/dist ./public
# HOME dans le volume : identifiants des harnais (~/.claude, ~/.codex…), clés SSH, config gh et git.
# Les harnais eux-mêmes vont dans /data/harnesses.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATA_DIR=/data \
    HOME=/data/home \
    WEB_DIST_DIR=/app/public \
    PATH=/app/node_modules/.bin:$PATH
VOLUME /data
USER node
EXPOSE 3000
CMD ["node", "dist/index.js"]
