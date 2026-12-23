# AGENTS.md

This file provides guidance to coding agents (Claude Code, Codex, OpenCode, Copilot…) when working
with code in this repository.

Kanbrigade is a self-hosted kanban board that hands each ticket to coding agents (Claude Code, Codex,
OpenCode, Copilot): a **spec** agent writes the spec, a **dev** agent implements it and opens the
PR, a **review** agent reviews it. The README is the project's front page (pitch, screenshots,
quick start, simplified architecture); the functional reference lives in `docs/`: `features.md`
(what each part does), `self-hosting.md` (Docker, server requirements, data),
`authentication.md` (single-user and OIDC multi-user modes) and `development.md`. Keep them up to
date when behavior changes; the README only when the overview or the quick start changes.

## Commands

pnpm monorepo, Node ≥ 24 (`.nvmrc`).

```sh
pnpm install
cp .env.example .env
pnpm dev                 # web on :5173 (Vite), API on :3000 (tsx watch)
pnpm build
pnpm typecheck           # tsc + vue-tsc
pnpm test                # Vitest in every package
pnpm test:e2e            # Playwright scenarios (e2e/, see docs/development.md)
pnpm lint                # ESLint
pnpm format              # Prettier (format:check in check mode)
pnpm knip                # unused files, exports and dependencies
pnpm --filter @kanbrigade/server db:generate   # Drizzle migration after editing src/db/schema.ts
pnpm tools:bump          # latest versions of the tools installed on demand (--group, --dry-run)
```

Single test file / single test:

```sh
pnpm --filter @kanbrigade/server exec vitest run src/runs/run-service.test.ts
pnpm --filter @kanbrigade/server exec vitest run -t "test name"
```

The `Checks` workflow (`.github/workflows/checks.yml`) runs `lint`, `format:check`, `knip`,
`typecheck`, `test` and the Playwright end-to-end scenarios (`test:e2e`) on every pull request.
`.github/workflows/publish.yml` runs the same checks (it calls `checks.yml`),
then builds the Docker image and publishes it on GHCR: push to `main` → `main` (and
`main-<sha>`), version tag `x.y.z` → `latest` (and `x.y.z`). Nothing is deployed from the
repository: deployments pull the image tag they track. `docker-compose.yml` is the reference
deployment for users: keep it generic (no reverse proxy, domain or host of a given server).
Releases are cut by the manual `Release` workflow (`.github/workflows/release.yml`, run from `main`
with a `patch`/`minor`/`major` bump, or `dry_run` to preview): it tags the next semver version, publishes a GitHub release whose
notes git-cliff generates from the Conventional Commits since the last tag (`cliff.toml`), and
dispatches the image build of that tag. The weekly `Bump tools` workflow
(`.github/workflows/bump-tools.yml`) runs `pnpm tools:bump` (latest upstream versions and
checksums of the tools installed on demand), checks the result, and opens or updates the
`chore/bump-tools` and `chore/bump-harnesses` PRs.

API docs: http://localhost:3000/api/docs (OpenAPI generated from the zod schemas).

## Architecture

- `packages/shared` — zod schemas and types shared by front and back (projects, tickets, runs,
  questions, settings, harnesses, forges, and the `ServerEvent` union). Exported as TS source, no
  build step. Any API or event shape change starts here.
- `apps/server` — Fastify 5 with `fastify-type-provider-zod`: routes validate and serialize with the
  shared zod schemas, which also produce the OpenAPI spec. ESM: relative imports use `.js`
  extensions.
- `apps/web` — Vue 3 + Pinia + Vue Router PWA. `@/` aliases `src/`. `api/client.ts` wraps `fetch`
  on `/api`; `composables/useServerEvents.ts` holds the single WebSocket (`/ws`) and dispatches each
  `ServerEvent` to the matching Pinia store (`upsert`/`remove`), so stores stay in sync without
  refetching.

### Server wiring

`apps/server/src/app.ts` (`buildApp`) is the composition root: it builds every service by hand
(no DI container), registers routes under `/api`, plus `/ws`, the terminal routes and the platform
MCP servers, and serves the Vue build in production. `AppOptions` lets tests inject fake
`AgentRunner`s, a fake `ChatRunner` and a fake `ForgeConnector`. Each domain folder (`projects/`,
`tickets/`, `runs/`, `chat/`, `forges/`, `harnesses/`, `dev-tools/`, `apks/`, `previews/`,
`settings/`, `skills/`, `system/`, `users/`, `usage/`, `notifications/`, `automations/`) has a `*-service.ts`
and a `routes.ts`. `apks/` holds the APKs the dev agent builds in Android projects, served through
the same `/api/apks/<token>/<file>` links (and QR codes) as CI APKs. `auth/` holds the sessions and
the OIDC login (`auth-service.ts`), the per-user ownership guard (`ownership.ts`) and the
cross-site and security-header guards (`browser-guards.ts`); `accounts/` gives each user's
processes their HOME and credentials; `browser/` drives the previews' Chromium.

Services publish changes on `EventBus` (`events/event-bus.ts`), which `/ws` relays to the browser
and `PushNotifier` (`notifications/`) turns into notifications to the project owner: Web Push to
their devices (`push_subscriptions`; the service worker is `apps/web/src/sw/sw.ts`) and their
Gotify, ntfy, Discord, Slack, Teams, Telegram or custom webhooks (`notification_webhooks`; `webhook-request.ts` holds the
format of each service). When adding state the UI shows, emit an event and
handle it in `useServerEvents`.

### Data

- SQLite via Drizzle (`db/schema.ts`, migrations in `apps/server/drizzle/`, applied at startup):
  projects, runs, questions, settings, forge tracking.
- Tickets are **not** in SQLite: one markdown file per ticket with frontmatter, behind the
  `TicketStore` interface (`tickets/ticket-store.ts`, `fs-ticket-store.ts`).
- Everything lives under `DATA_DIR` (`./data` in dev, `/data` in Docker): db, tickets, repo clones,
  one git worktree per ticket (branch `ticket/<id>-<slug>`), harnesses, `tools/` (`bin/` with `gh`,
  `glab` and `mise`, `mise/` tool versions, `android/` SDK and JDK; its own volume when one is
  mounted on it), APKs.

### Agent runs

`runs/run-service.ts` is the core: SQLite-backed queue with a parallelism limit, auto-start when a
ticket enters a column set to start its agent, a successful agent moves the ticket to its column's
`onSuccess`, and recovery on restart.

- Workflow and profiles: a project's board is its `workflow` (`packages/shared/src/column.ts`:
  ordered columns, each with an optional agent profile, `autoStart`, `onSuccess`, `onBlocking`,
  `chat`; an entry and an end column). Runs play an agent profile (`run.role`, the profile's id):
  the library lives in the settings (`agentProfiles`, `agent-profile.ts`), with the built-in
  spec, dev, review, docs, security-audit, pr-review and analyst (`BUILTIN_PROFILES`, their
  prompts in `agent-prompts.ts`). Never test a role or a column by name: read the profile's capabilities
  (`access`, `tools`, `git`) and the workflow (`findColumn`, `workflow.done`, `codeColumns`).
  Templates are in `workflow-templates.ts`: they only name built-in profiles.

- Async mode: `agents/acp-runner.ts` drives the harness over the Agent Client Protocol (one ACP
  process per run, permissions by the profile's access: only `write` modifies the repo).
- Sync mode: the harness CLI in a tmux session (`agents/tmux.ts`), streamed to xterm.js through
  `terminal/routes.ts`.
- Both modes talk back through the platform MCP server (`mcp/platform-mcp.ts`, `/mcp/<per-run
token>`: `get_ticket`, `get_attachment`, `update_ticket`, `ask_user`, `set_pull_request`,
  `submit_review`). The ticket is the single source of truth.
- External MCP servers: a catalog in the settings (`mcpServers`, header and env values masked
  like the tokens), enabled per project and per role (`project.mcpServers`). `RunService` and
  `ChatService` resolve them; `agents/mcp-servers.ts` maps them to ACP, and each harness's
  `sync()` to its CLI format. Read-only roles only get the tools of a server flagged
  `trustedReadOnly` (`toolServer` finds a tool's server from its name).
- Skills: the library (`skills/skill-service.ts`, `DATA_DIR/skills/`) is enabled per project and
  per role (`project.skills`). Before each run, and after each chat checkout sync,
  `skills/skill-installer.ts` swaps the installed skills for the role's, in the folder the
  harness reads (`skillDirs` in `harnesses/catalog.ts`), excluded from git through the clone's
  `info/exclude`; a skill of the same name in the repository wins.
- `agents/prompts.ts` builds the system prompts (including git conventions and language);
  `agents/agent-env.ts` builds the agents' environment (PATH, git credentials, git identity, mise
  shims, Android SDK and JDK); `RunService` passes it to the runner as `ctx.env` and to tmux.
- Harnesses, `gh`/`glab`, `mise` and the Android SDK are installed on demand at pinned versions
  (`harnesses/versions.json` and `dev-tools/versions.json`, bumped by `pnpm tools:bump`; the
  Android command-line tools stay pinned by hand in `dev-tools/android-sdk.ts`). Harnesses
  install with `npm ci` from their lockfile in `harnesses/locks/`: after editing
  `harnesses/versions.json` by hand, run `pnpm tools:bump --relock`. Installs are driven by
  `harnesses/catalog.ts`, `forges/forge-clis.ts` and one installer per tool in `dev-tools/`, behind
  `dev-tools/dev-tool-service.ts`). Projects opt into mise and the Android SDK. All three share
  the install state machine of `dev-tools/install-tracker.ts`; forge CLIs and dev tools also share
  `dev-tools/tool-installs.ts` (version files, server-installed detection) and download through
  `dev-tools/download.ts` (streamed, checksum verified). On the web, `ToolInstallList.vue` and
  `TerminalLoginDialog.vue` serve them all.
- `forges/forge-service.ts` polls GitHub/GitLab (no webhooks) for PR state, CI jobs and APK
  artifacts; a merged PR moves the ticket to Done.

`runs/run-service.test.ts` is an integration test of a full run cycle: it builds the real app
against a temp git repo with a `FakeRunner`.

### Automations

`automations/automation-service.ts` reads the triggers of each project's rules, applies the filters,
the trust level and the limits, and creates executions that `executor.ts` carries through (run,
review, ticket, merge). The catalog in `packages/shared/src/automation.ts` (`TRIGGER_TYPES`,
`ACTION_TYPES`) declares the fields, defaults and needs of each type; the form renders from it, and
`automationProblem` checks a rule on both sides. A trigger is a reader in `automations/triggers/`
that returns events of one shape (`event.ts`: key, title, url, variables, trust, optional target):
a new one needs its reader and its catalog entry. Every field
has a default, so a new option needs no migration. Templates exist on the web only
(`lib/automation-templates.ts`). A run without a ticket has `ticketId` 0 and a `subject`
(`RunSubject`). The security rules are checked in the service and before each launch, never only in
the form.

### Previews

`previews/preview-service.ts` runs a ticket's app from its worktree on a local port (install then
start commands from `previews/presets.ts`, or a static server for plain sites), in memory only.
`browser/` drives one headless Chromium (installed on demand as the `chromium` dev tool) over CDP
on `--remote-debugging-pipe` (`browser/cdp.ts`): one browser context per preview
(`browser/browser-tab.ts`), screencast as JPEG frames to the viewer's WebSocket
(`/ws/previews/<project>/<ticket>`, `PreviewServerMessage`/`PreviewClientMessage` in
`packages/shared/src/preview.ts`) and its input replayed as CDP input events. Pages and script
requests to Kanbrigade's port or private addresses are blocked (`browser/navigation.ts`).
`browser/browser-service.test.ts` needs a Chrome: it runs with `CHROME_PATH` set.

### Chat agent

`chat/chat-service.ts` runs conversations with a project's chat agent, outside `RunService` (no
ticket, no queue). The agent reads, read only, its own detached worktree of `origin/<branch>`
(`Workspaces.syncChatCheckout`, fetched before every turn; the clone's checked-out branch is never
updated and holds the `.kanban/` tickets of the repo store), and reaches the
tickets through its own MCP server (`mcp/chat-mcp.ts`, `/mcp/chat/<per-conversation token>`). It
only puts tickets in the workflow's columns flagged `chat`, where no agent auto-starts. Projects cited with `@projet`
(or read through the `project_code` tool) join the conversation (`linkedProjects`): their copy is
synced at every turn too, and the ticket tools take a `project` parameter. Each change is stored as a
`ticket` entry of the thread with the ticket's previous state, which `undo` puts back. The same
server changes the settings of the project's owner (MCP catalog, skills, agent profiles, project
activations, workflows and automations) through `chat/chat-settings.ts`, which calls the services the
settings routes use (an automation it writes is always saved switched off: only the user switches
it on); each change is a `settings` entry (`ChatSettingsAction`) undone the same way, stored
with the MCP secrets in clear and masked on the way out. One ACP
process per conversation stays open between messages (`chat/chat-runner.ts`, built on
`agents/acp-session.ts`, which `AcpRunner` shares) and stops after 15 minutes idle; the next message
resumes the session. `chat/chat-service.test.ts` drives it with a fake runner that calls the real
MCP server.

## Conventions

- Code, code comments, log messages, the README and `docs/` are in **English**, CI workflows included
  (comments, step names, error messages). Older code still has French comments: write new ones in
  English.
- The UI is translated with vue-i18n (French and English, picked by the `language` setting): every
  UI string goes through `t()` / `$t()` (or `<i18n-t>` around links), with its key in both
  `apps/web/src/i18n/locales/fr.ts` and `en.ts` (`en` is typed on `fr`, and
  `i18n.test.ts` checks the keys the code uses). Labels of shared enums (columns, roles,
  statuses…) are translated from their ids in `lib/labels.ts`. Agent prompts have one text per
  locale in `apps/server/src/agents/prompts/{fr,en}.ts`.
- The API returns codes, not text meant for the user: errors are `HttpError(status, code,
params)` (`lib/http-error.ts`) with a code of `ERROR_MESSAGES` (`packages/shared/src/errors.ts`,
  English text with `{param}` placeholders, the parameters typed from it), and the web
  translates `errors.<code>` (`lib/errors.ts`; French in `fr.ts`, English reused from the shared
  texts). State the UI shows (preview, forge errors) carries an `ErrorInfo` the same way, and the
  shared zod checks use a code as their message. What only the agents read (MCP tool
  descriptions and results) is plain English.
- Prettier: no semicolons, single quotes, width 100, trailing commas.

### Commits and pull requests

- [Conventional Commits](https://www.conventionalcommits.org), written in **English**: commit
  subject, commit body, PR title and PR description. Lowercase imperative subject, no trailing
  period, usually no scope (e.g. `feat: let projects install their tool versions with mise`,
  `fix: rewrite forge SSH URLs to HTTPS`). Types in use: `feat`, `fix`, `ci`, `chore`.
- Branches are named `<type>/<short-topic>` (e.g. `feat/forge-repo-picker`) and PRs target
  `main` (published as the `main` image); `latest` is the last release. Commit subjects end up in
  the release notes: `feat`, `fix`, `perf` and `refactor` get their own section, `build`, `chore`
  and `ci` are left out.
- The PR title is the Conventional Commit subject. The description follows the sections
  `## Problem`, `## Changes` (grouped under `###` subheadings when large) and `## Tests`.
