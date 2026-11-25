<div align="center">

<img src="apps/web/public/icon.svg" alt="" width="72" height="72" />

# Kanbrigade

**A self-hosted kanban board where coding agents pick up the tickets.**

Drop a ticket in a column and an agent takes it from there: one writes the spec, one implements it
and opens the pull request, one reviews it. You stay in charge of the board, answer the agents'
questions, and merge.

[Quick start](#quick-start) · [Features](#features) · [How it works](#how-it-works) ·
[Architecture](#architecture) · [Documentation](#documentation)

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)

</div>

![The Kanbrigade board: tickets from Backlog to Done, with an agent waiting for an answer in Spec and reviewed tickets in Review](docs/media/board.png)

## Demo

![Demo: a ticket goes to Spec, the agent asks a question, writes the spec, the dev agent implements it, the review agent reviews it, then the app of the ticket runs in the preview](docs/media/demo.gif)

<!--
  To get an inline video player on GitHub, drag docs/media/demo.mp4 into the README editor on
  github.com: it uploads the file and inserts a https://github.com/user-attachments/assets/… link.
  Put that link on its own line here.
-->

_Real run, recorded on a tiny pomodoro app with Claude Code (Haiku), sped up while the agents work.
Full video: [`docs/media/demo.mp4`](docs/media/demo.mp4)._

## Why Kanbrigade

Kanbrigade does not try to replace Claude Desktop, the Codex app or the other dedicated agent
apps: they stay the best place for a long session at your desk. It covers what they leave out:
working on your projects from any browser, and letting agents from several providers share the
work. It gives them the tool teams already use to split and follow work, a kanban board, and keeps
you in the loop where it matters:

- **Work from anywhere, with just a browser.** The agents, the repositories and the builds run on
  your server; a computer or a phone with an internet connection is enough, even a slow one. Close
  the tab and come back later: the agents keep working.
- **Several providers, no lock-in.** Claude Code, Codex, OpenCode (and the many providers it
  supports) and GitHub Copilot are installed on demand and log in with your own subscriptions. Pick
  a harness and a model per column, say one model writes the spec, another codes and a third
  reviews, and switch whenever a provider's terms, prices or models change.
- **A workflow, not a prompt.** By default Backlog › Spec › Ready › Dev › Review › Done: a ticket
  that enters an agent column starts that agent, and its success moves the ticket on. A blocking
  review sends it back to Dev. Columns, agents and their prompts are yours to change.
- **Agents ask, you answer.** When an agent needs a decision it asks a multiple-choice question,
  and you get a push notification on your phone or desktop.
- **Parallel and isolated.** Each ticket gets its own git worktree and branch, so several agents
  work on the same repository at once without stepping on each other.
- **See the result before the PR.** The ticket's diff, a live preview of its app streamed from
  the server, and a QR code to install the APK of Android projects.
- **Self-hosted, one container.** One Docker image, one volume, SQLite. Tickets are plain
  markdown files, optionally stored in the repository itself.

## Limitations

Kanbrigade runs agents that execute code on its server. Know these two limits before exposing it:

- **No authentication by default.** In single-user mode (the default) anyone who reaches the
  interface can start agents. Keep it on `localhost` or a trusted network, put it behind a reverse
  proxy that authenticates, or turn on the multi-user mode with an OpenID Connect SSO
  ([Authentication](docs/authentication.md)).
- **No isolation between users in multi-user mode.** Each user has their own projects, settings
  and agent accounts, but every agent runs as the same system user: one user's agent can read
  another user's files (repositories, worktrees, credentials). The multi-user mode suits a team
  whose members trust each other, not strangers.

## Quick start

You need Docker with Compose, and an account on at least one coding agent (Claude, ChatGPT,
GitHub Copilot or any provider OpenCode supports).

```sh
mkdir kanbrigade && cd kanbrigade
curl -O https://raw.githubusercontent.com/MatthieuTinnes/Kanbrigade/main/docker-compose.yml
docker compose up -d
```

Open **http://localhost:3000**. The onboarding then walks you through:

1. **Installing a harness** (Claude Code, Codex, OpenCode or Copilot), downloaded into the data
   volume in a minute or two.
2. **Logging in** to its provider, in a terminal right in the page.
3. **Connecting GitHub or GitLab** (optional): the dev agent opens pull requests with `gh` or
   `glab`, and Kanbrigade follows their CI.

Then create a project from a repository URL, add a ticket, and move it to **Spec**.

To update: `docker compose pull && docker compose up -d` (migrations run at startup). Image tags,
reverse proxies, memory limits and backups are covered in [Self-hosting](docs/self-hosting.md).

## Features

<table>
<tr>
<td width="50%" valign="top">

**Agents that ask before they guess**

![An agent's run: its tool calls, and a multiple-choice question waiting for an answer](docs/media/run.png)

The run page streams what the agent does. Questions arrive as choices, with the agent's
recommendation first.

</td>
<td width="50%" valign="top">

**One page per ticket**

![The ticket page: workflow timeline, spec written by the agent, development info and run history](docs/media/ticket.png)

The timeline shows where the ticket is and what its agent is doing; the next step is one click.

</td>
</tr>
<tr>
<td valign="top">

**Review the diff**

![The Diff tab of a ticket, with the changes of its branch](docs/media/diff.png)

The changes of the ticket's branch, with the review agent's remarks one tab away.

</td>
<td valign="top">

**Plan with the chat agent**

![The chat agent proposing tickets for a feature, created on the board with an undo button](docs/media/chat.png)

A read-only agent that knows the code helps you split a feature into tickets, and can set
Kanbrigade up for you.

</td>
</tr>
<tr>
<td valign="top">

**Try the app of a ticket**

![The preview of a ticket: the pomodoro app built by the agent, with its progress ring, running in the page](docs/media/preview.png)

The ticket's app runs on the server from its branch; the page streams it and sends your clicks
and keys back. No deploy, no port to open.

</td>
<td valign="top">

**From your phone**

<p align="center"><img src="docs/media/phone.png" alt="The board on a phone: an agent's question on its ticket card, with the bottom navigation" width="260" /></p>

Installable PWA with push notifications: answer an agent or move a ticket from anywhere.

</td>
</tr>
</table>

And also:

- **Two modes**: asynchronous agents driven over the
  [Agent Client Protocol](https://agentclientprotocol.com), or the harness's own CLI in a terminal
  in the browser, to pair with it.
- **Agent profiles**: spec, dev and review are built in; add your own (security audit, docs…) with
  their access rights (read only, run commands, write), tools and prompt.
- **MCP servers and skills**: give each role the external MCP servers (Jira, Sentry, docs…) and
  [Agent Skills](https://agentskills.io) it needs, per project.
- **Forge tracking**: GitHub and GitLab (self-hosted included) pull requests, CI jobs and
  artifacts; a merged PR moves the ticket to Done.
- **Project tools**: [mise](https://mise.jdx.dev) installs the Node, Python, Java… versions your
  repository asks for; the Android SDK builds APKs.
- **Usage**: tokens and estimated cost per project, agent, model and ticket.
- **PWA**: installable on a phone, with Web Push notifications. English and French.
- **Multi-user**: OpenID Connect SSO (Authelia, Authentik, Keycloak, Google…), each user with
  their own projects, settings and agent accounts.

The full functional reference is in [docs/features.md](docs/features.md).

## How it works

1. **A project is a git repository.** Kanbrigade clones it into its data volume.
2. **A ticket is a markdown file** with YAML frontmatter, stored by Kanbrigade or in the
   repository's `.kanban/` folder.
3. **Moving a ticket into an agent column queues a run.** Runs wait in a queue with a parallelism
   limit, and survive a restart.
4. **The agent works in the ticket's worktree** (branch `ticket/<id>-<slug>`), with a system prompt
   built from its profile, the project's conventions and the ticket.
5. **The agent talks back through Kanbrigade's MCP server**: it reads and updates the ticket, asks
   questions, declares its pull request or submits its review. The ticket stays the single source
   of truth, whatever the harness.
6. **When the run succeeds, the ticket moves on** to the column's next stage, which may start the
   next agent. A merged pull request moves it to Done.

## Architecture

```mermaid
flowchart LR
  subgraph browser["Browser"]
    ui["Vue 3 PWA"]
  end

  subgraph server["Kanbrigade server · one container"]
    api["REST API + WebSocket<br/>(Fastify)"]
    runs["RunService<br/>queue · parallelism"]
    mcp["Platform MCP server"]
    forge["Forge tracking"]
    preview["Previews<br/>headless Chromium"]
  end

  subgraph data["DATA_DIR volume"]
    db[("SQLite")]
    tickets["Tickets<br/>markdown files"]
    worktrees["Git worktrees<br/>one per ticket"]
  end

  agent["Coding agent<br/>Claude Code · Codex<br/>OpenCode · Copilot"]
  gh["GitHub / GitLab"]

  ui <-->|"HTTP · live events"| api
  api --> runs
  runs -->|"ACP or tmux"| agent
  agent -->|"edits, commits"| worktrees
  agent -->|"get_ticket · ask_user<br/>update_ticket · submit_review"| mcp
  mcp --> tickets
  agent -->|"push · open PR"| gh
  forge -->|"polls PRs, CI, artifacts"| gh
  runs --> db
  preview --> worktrees
```

- **`packages/shared`**: zod schemas shared by the front and the back. They validate the API,
  type the web client and generate the OpenAPI docs (`/api/docs`).
- **`apps/server`**: Fastify 5. Each domain (projects, tickets, runs, chat, forges, previews…) is
  a service plus its routes. Services publish every change on an event bus, relayed to the
  browsers over a WebSocket and turned into push notifications.
- **`apps/web`**: Vue 3, Pinia and Vue Router. A single WebSocket keeps the stores in sync: the
  board updates live, without refetching.
- **Agents** run as separate processes: driven over the Agent Client Protocol (asynchronous mode)
  or in a tmux session streamed to xterm.js (synchronous mode). Their way back is always the
  platform MCP server, with a token per run.
- **State** lives in one volume: SQLite (projects, runs, questions, settings) through Drizzle, the
  tickets as markdown files, a clone and worktrees per project, and the tools installed on demand.

[AGENTS.md](AGENTS.md) goes into the details.

## Documentation

| Document                                 | Contents                                                         |
| ---------------------------------------- | ---------------------------------------------------------------- |
| [Features](docs/features.md)             | What each part of the application does, and how                  |
| [Self-hosting](docs/self-hosting.md)     | Docker image and tags, reverse proxy, server requirements, data  |
| [Authentication](docs/authentication.md) | Single-user mode, multi-user mode with OpenID Connect            |
| [Development](docs/development.md)       | Running from source, scripts, tests                              |
| [AGENTS.md](AGENTS.md)                   | Architecture and conventions, for contributors and coding agents |
| API reference                            | `/api/docs` on any instance (OpenAPI)                            |

## Contributing

Issues and pull requests are welcome. To run it from source:

```sh
pnpm install
cp .env.example .env
pnpm dev   # web on http://localhost:5173, API on http://localhost:3000
```

Before opening a PR, `pnpm lint`, `pnpm format:check`, `pnpm typecheck` and `pnpm test` should
pass (the CI runs them, plus `pnpm knip`). Commits and PR titles follow
[Conventional Commits](https://www.conventionalcommits.org). See
[docs/development.md](docs/development.md) and [AGENTS.md](AGENTS.md).

## License

Kanbrigade is free software under the [GNU Affero General Public License v3.0](LICENSE)
(AGPL-3.0-only). You may use, modify and self-host it; if you let others use a modified version
over a network, you must offer them its source code under the same license.
