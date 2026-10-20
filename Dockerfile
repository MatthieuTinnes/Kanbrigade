FROM node:24-bookworm-slim AS base
RUN npm install --global pnpm@11.1.2
WORKDIR /app

FROM base AS build
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --recursive build
RUN pnpm --filter @kanbrigade/server deploy --prod --legacy /out

FROM node:24-bookworm-slim AS runtime
RUN apt-get update \
  && apt-get install -y --no-install-recommends git openssh-client ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir /data && chown node:node /data
WORKDIR /app
COPY --from=build /out ./
COPY --from=build /app/apps/web/dist ./public
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATA_DIR=/data \
    WEB_DIST_DIR=/app/public
VOLUME /data
USER node
EXPOSE 3000
CMD ["node", "dist/index.js"]
