# Development

Kanbrigade is a pnpm monorepo (Node ≥ 24, see `.nvmrc`). [AGENTS.md](../AGENTS.md) describes the
architecture and the conventions in depth, for humans and coding agents alike.

## Structure

```
apps/
  web/        Vue 3 + Vite + Pinia + Vue Router, PWA
  server/     Fastify: REST/OpenAPI API, WebSocket, SQLite (Drizzle), agents, MCP server
packages/
  shared/     Shared zod schemas: project, ticket, run, question, events, settings
```

## Getting started

```sh
pnpm install
cp .env.example .env
pnpm dev            # web on http://localhost:5173, API on http://localhost:3000
```

- API documentation: http://localhost:3000/api/docs (OpenAPI generated from the zod schemas)
- Event stream: WebSocket `/ws`

Running outside Docker, the server needs a few tools of its own (`npm`, `git`, `tmux`…): see
[self-hosting.md](self-hosting.md#server-requirements).

## Scripts

| Command                                        | Purpose                                                        |
| ---------------------------------------------- | -------------------------------------------------------------- |
| `pnpm dev`                                     | front and back in watch mode                                   |
| `pnpm build`                                   | build of every package                                         |
| `pnpm typecheck`                               | TypeScript check (including `vue-tsc`)                         |
| `pnpm test`                                    | Vitest tests (including an integration test of a run's cycle)  |
| `pnpm lint` / `pnpm format`                    | ESLint / Prettier                                              |
| `pnpm knip`                                    | unused files, exports and dependencies (run by the CI)         |
| `pnpm --filter @kanbrigade/server db:generate` | Drizzle migration after editing `src/db/schema.ts`             |
| `pnpm tools:bump`                              | latest versions and checksums of the tools installed on demand |

The `Bump tools` workflow runs `pnpm tools:bump` every Monday, checks the result (lint, typecheck,
tests) and opens or updates one PR per group: `chore: bump tool versions` (mise, gh, glab,
Chromium, JDK 17) and `chore: bump harness versions`. Once deployed, the update is offered in the
settings. The Android command-line tools stay pinned by hand. The workflow needs the repository
setting “Allow GitHub Actions to create and approve pull requests”.
