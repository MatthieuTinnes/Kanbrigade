<div align="center">

<img src="apps/web/public/icon.svg" alt="" width="72" height="72" />

# Kanbrigade

**A self-hosted kanban board where coding agents pick up the tickets.**

Drop a ticket in a column and an agent takes it from there: one writes the spec, one implements it
and opens the pull request, one reviews it. You stay in charge of the board, answer the agents'
questions, and merge. Automations launch them without you: a pull request to review, a
`/kanbrigade` comment to answer, a CI to repair.

[Quick start](#quick-start) · [Features](#features) · [How it works](#how-it-works) ·
[Documentation](#documentation)

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)

</div>

## Demo

https://github.com/user-attachments/assets/a216df16-92aa-4f34-bdd0-6578d6190734

_Real run, recorded on a tiny pomodoro app with Claude Code (Haiku), sped up while the agents work:
a ticket from its spec to its pull request, then two automations, a review and a `/kanbrigade`
comment. Full video: [`docs/media/demo.mp4`](docs/media/demo.mp4)._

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

## Features

Kanbrigade does not replace Claude Desktop, the Codex app and the like: they stay the best place
for a long session at your desk. It adds what they leave out: working on your projects from any
browser, and letting agents from several providers share the work on a kanban board.

- **Work from anywhere.** Agents, repositories and builds run on your server. Close the tab, they
  keep working, and a push notification tells you when one has a question.
- **No lock-in.** Claude Code, Codex, OpenCode and GitHub Copilot, with your own subscriptions.
  Pick a harness, a model and a reasoning effort per column.
- **Your workflow.** By default Backlog › Spec › Ready › Dev › Review › Done, and a blocking review
  sends the ticket back to Dev. Columns, agents, prompts, MCP servers and skills are yours to set.
- **Parallel and isolated.** Each ticket gets its own git worktree and branch.
- **Connected to your forge.** GitHub and GitLab pull requests and CI; a merged PR moves the ticket
  to Done.
- **Automations.** An issue, a pull request, a finished CI, a comment, an RSS feed or a schedule
  launches an agent, a review or a merge, with or without a ticket.
- **Self-hosted.** One container, one volume, SQLite. Tickets are plain markdown files. English and
  French, multi-user with OpenID Connect.

<table>
<tr>
<td width="50%" valign="top">

**One page per ticket**

![The ticket page: workflow timeline, spec written by the agent, development info and run history](docs/media/ticket.png)

The spec, the pull request, the runs and the next step.

</td>
<td width="50%" valign="top">

**Plan with the chat agent**

![The chat agent proposing tickets for a feature, created on the board with an undo button](docs/media/chat.png)

A read-only agent that knows the code splits a feature into tickets.

</td>
</tr>
<tr>
<td valign="top">

**Try the app of a ticket**

![The preview of a ticket: the pomodoro app built by the agent, with its progress ring, running in the page](docs/media/preview.png)

The app runs on the server from its branch and is streamed to the page.

</td>
<td valign="top">

**From your phone**

<p align="center"><img src="docs/media/phone.png" alt="The board on a phone: an agent's question on its ticket card, with the bottom navigation" width="260" /></p>

Installable PWA: answer an agent or move a ticket from anywhere.

</td>
</tr>
</table>

Also: the harness's own CLI in a browser terminal, custom agent profiles, project tool versions with
mise, Android APK builds, and token and cost tracking. Everything is described in
[docs/features.md](docs/features.md).

### Automations

_When_ something happens, _do_ something. Start from a template, or fill the form in yourself:

- **Review the pull requests.** Every pull request opened or updated is reviewed by an agent that
  only reads, and the review is published on GitHub or GitLab.
- **On request.** Write `/kanbrigade` in a comment and the agent does what you ask. On a pull
  request, it pushes to its branch; on an issue, it opens a pull request:

  > /kanbrigade fix the blocking remark and the suggestions of the review

- **And also:** answer a labelled issue, repair a failing CI, merge or repair the dependency bumps,
  audit the project every week, follow an RSS feed.

<table>
<tr>
<td width="50%" valign="top">

**The review is on the pull request**

![A review published by Kanbrigade on a GitHub pull request, with one blocking remark about the Space key](docs/media/automation-review.png)

The reviewer sorts its remarks: blocking, suggestions, questions.

</td>
<td width="50%" valign="top">

**One comment, and it is fixed**

![The comment “/kanbrigade fix the blocking remark and the suggestions of the review”, the commit the agent pushed, and the new review without any blocking remark](docs/media/automation-comment.png)

The agent pushes its commit, which gets its own review.

</td>
</tr>
</table>

_The same pull request, for real:
[focus-demo#1](https://github.com/MatthieuTinnes/focus-demo/pull/1)._

Strangers cannot drive your agents: only the comments of the accounts you allow are obeyed, and
what comes from outside the project only gets an agent that reads. A merge can wait for your
approval. Each automation has its daily limit and its own notifications
([more](docs/features.md)).

## How it works

```mermaid
flowchart LR
  ui["Browser<br/>Vue 3 PWA"]
  server["Kanbrigade<br/>Fastify · SQLite"]
  agent["Coding agent<br/>one git worktree per ticket"]
  forge["GitHub / GitLab"]

  ui <-->|"HTTP · live events"| server
  server -->|"starts runs"| agent
  agent -->|"MCP: ticket, questions, review"| server
  agent -->|"push · PR"| forge
  server -->|"follows PRs and CI"| forge
```

1. A ticket (a markdown file) enters an agent column, which queues a run.
2. The agent works in the ticket's own git worktree, on the branch `ticket/<id>-<slug>`.
3. Through Kanbrigade's MCP server, it updates the ticket, asks its questions, declares its pull
   request or submits its review.
4. On success the ticket moves on, which may start the next agent.

Automations take the same path without the board: Kanbrigade reads the forge every two minutes (no
webhook to set up), and the agent works in a worktree of its own, removed afterwards.

It is a pnpm monorepo: `apps/server`, `apps/web` and the zod schemas they share in
`packages/shared`. [AGENTS.md](AGENTS.md) goes into the architecture.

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
