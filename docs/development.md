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
| `pnpm test:e2e`                                | Playwright end-to-end scenarios (web build, then `e2e/`)       |
| `pnpm lint` / `pnpm format`                    | ESLint / Prettier                                              |
| `pnpm knip`                                    | unused files, exports and dependencies (run by the CI)         |
| `pnpm --filter @kanbrigade/server db:generate` | Drizzle migration after editing `src/db/schema.ts`             |
| `pnpm tools:bump`                              | latest versions and checksums of the tools installed on demand |

## End-to-end tests

`e2e/` drives the real application in Chromium with [Playwright](https://playwright.dev): the
server of `e2e/server/main.ts` builds it with `buildApp` on a throwaway `DATA_DIR` (in the
system's temp folder, wiped at each start) and serves the web build. Nothing reaches the outside:
the HOME is empty, the tokens of the environment are removed, and fakes stand in for what would
(`e2e/server/fakes.ts`):

- **Agents**: `FakeAgentRunner` plays every profile through the real platform MCP server (the
  spec rewrites the ticket, the dev commits on the ticket's branch, the review submits its
  remarks). Markers in a ticket's title pick a scenario: `[ask]` asks a question, `[fail]`
  fails, `[slow]` works until stopped, `[block]` makes the review blocking.
- **Chat**: `FakeChatRunner` answers, `[create: <title>]` creates a ticket, `[ask]` asks a
  question, `[slow]` waits until stopped.
- **Forge**: `https://github.com/e2e/<repo>.git` clones a fixture repository (a git
  `insteadOf` in the test HOME) and its PRs and CI are those a test declares with
  `PUT /e2e/forge/pulls`. The issues and pull requests the automations read are in a
  `MemoryForge` per repository, filled with `PUT /e2e/forge/<repo>`.
- **Feeds**: `/e2e/feeds/<name>` serves an RSS feed with the articles of the last `PUT` there.

```sh
pnpm exec playwright install chromium    # once, from e2e/
pnpm test:e2e                            # builds the web, then runs every scenario
pnpm --filter @kanbrigade/e2e test:e2e -- tests/chat.spec.ts --headed   # without rebuilding
pnpm --filter @kanbrigade/e2e server     # the same server alone, on :4173, to explore by hand
```

The tests share one server (one worker): each works in its own project, named with
`uniqueName`, and puts back the global settings it changes. A test fails on a page error, a
console error or a 5xx answer of the API, not only on its assertions. A known bug is marked with
`test.fail()` (or `test.fixme()` when it is intermittent) and the branch that fixes it; remove the
mark once that branch is merged. Locally, a server already running on the port is reused: stop it
after changing `e2e/server/`.

The `Bump tools` workflow runs `pnpm tools:bump` every Monday, checks the result (lint, typecheck,
tests) and opens or updates one PR per group: `chore: bump tool versions` (mise, gh, glab,
Chromium, JDK 17) and `chore: bump harness versions`. Once deployed, the update is offered in the
settings. The Android command-line tools stay pinned by hand. The workflow needs the repository
setting “Allow GitHub Actions to create and approve pull requests”.
