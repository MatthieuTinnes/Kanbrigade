# Kanbrigade

Self-hosted kanban board that hands each ticket to coding agents (Claude Code, Codex, OpenCode,
GitHub Copilot):
by default a **spec** agent writes the spec, a **dev** agent implements it and opens the PR, a
**review** agent reviews it. Each project picks its own columns and the agent each one starts.

## Structure

```
apps/
  web/        Vue 3 + Vite + Pinia + Vue Router, PWA (“Atelier” design, direction A)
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

## How it works

1. **Projects**: one project = one git repository, cloned into `DATA_DIR/repos/<project>`.
   It is created from Projects › New project (repository, tickets, workflow, options: only the
   repository is required) and configured in its Settings, under the project in the side menu. The
   menu groups its entries by scope (current project, all projects, application) and collapses to
   icons with the `[` key.
2. **Tickets**: one markdown file per ticket (`<id>-<slug>.md`, metadata in frontmatter), in the
   data volume or in the repository’s `.kanban/` folder (`TicketStore` interface). A file that
   cannot be read (invalid frontmatter, say) is left off the board, which lists it with the reason
   until it is fixed; the other tickets stay usable.
   - _Creation_: the board’s “New ticket” button opens a small dialog (title, description, column)
     for quick creation. Its “Open full page” button switches, without losing what was typed, to
     the “New ticket” page (`/p/<project>/tickets/new`, column preselected with
     `?status=<column>`), laid out like the ticket page: full markdown editor and attachments from
     the start. These files stay in the browser (local preview) until “Create the ticket”: the
     ticket is then created in the entry column, its files uploaded and the description’s links pointed to
     them, then it moves to the chosen column. The agent of an auto-start column therefore sees the
     attachments from the start.
   - _Renaming_: the pencil next to the title, on the ticket page, makes it editable (Enter saves,
     Escape cancels). The slug follows the title as long as the ticket has no branch; once an agent
     or a preview has created its branch and worktree, it is frozen: only the title changes.
   - _Attachments_: the “Attachments” section of the ticket page adds files (button or drag and
     drop), shows them (thumbnail for images) and deletes them. Pasting or dropping an image into
     the description editor adds it too and inserts its link at the cursor (a pasted image without
     a name becomes `collage-<timestamp>.png`). Accepted: png, jpg, gif and webp images (no SVG)
     and text files (txt, md, json, yaml, log, csv, xml, html, css, sql, common source code…),
     10 MB maximum per file; the type is read from the extension. The files live next to the
     tickets, in `attachments/<id>/` (indexed by id: renaming the ticket moves nothing, deleting it
     erases them), with sanitized names and a suffix for duplicates (`capture-1.png`). They are not
     listed in the frontmatter. Agents see their list and absolute path in `get_ticket`, and read
     their content with `get_attachment` (image or text).
   - _Diff_: the Diff tab of the ticket page shows the changes of the ticket’s branch against the
     main branch (uncommitted changes of the worktree included), with the `+N −M` total in the tab
     and the header. The file summary links to each file’s block; each file has a sticky header
     (path, status, `+x −y`) and collapses. Colored, numbered lines, unified or side-by-side view
     (large screens); binary files and files over 1000 lines collapsed by default.
   - _Metadata_: the Metadata tab of the ticket page shows the frontmatter of its file, read only,
     as cards (identity, workflow, git, timeline with readable dates and durations; the technical
     field name shows on hover) or as the YAML itself, with a copy button. Deleting the ticket is in
     the “⋯” menu of the page header, behind a confirmation.
   - _Archiving_: a ticket in Done for longer than its project allows (project settings › General,
     7 days by default, 0: never; hourly check) is archived: it leaves the board, list view and
     the chat agent’s ticket list, and shows in the board’s “Archives” view (latest first, with
     an “Unarchive” button), where search still finds it. The ticket page archives a Done ticket
     by hand or unarchives it (`POST …/tickets/<id>/archive` and `…/unarchive`). The frontmatter
     keeps `doneAt` (arrival in Done) and `archivedAt`; moving a ticket out of Done clears both,
     so it goes back on the board. Tickets done before `doneAt` existed count from their last
     update.
3. **Workflow** (Project settings › Workflow): the columns of the board, in order. Each column has
   a title and an id (fixed once saved: the tickets' frontmatter and the runs refer to it), may
   start an agent profile when a ticket enters it, by itself or by hand, and may say where the
   ticket goes when the agent succeeds (`onSuccess`) and when its review has blocking remarks
   (`onBlocking`, profiles with `submit_review`). One column is the entry (new tickets arrive
   there), one the end (a merged PR moves the ticket there, archiving starts there); the columns
   flagged for it are open to the chat agent. The default workflow is Backlog › Spec › Ready ›
   Dev › Review › Done: a successful dev agent moves the ticket to Review, whose blocking remarks
   send it back to Dev. Templates (Spec, dev, review · No spec · With a security audit · With
   documentation · Kanban without agents) are offered at the project's creation and from its
   settings; a template that needs a profile the library lacks (security audit, docs writer) adds
   it. Removing a column that holds tickets asks where they go (`columnMoves` of
   `PATCH /api/projects/:id`, moved without starting any agent); a ticket whose column is gone
   shows in the entry column.
   - _Auto-start_: with the project's automatic start on, a ticket entering a column set to start
     by itself starts the column's agent, with the project's harness for the profile; the other
     columns wait for a start from the ticket.
   - _Lifecycle_: on the ticket page, a timeline of the workflow's columns is the only place where
     the stage changes and agents start. It shows the current stage and the state of its agent
     (running, question, finished, failed). A button offers the next step: “Start the spec agent”,
     “Approve: move to Ready”, “Send back to Dev” (blocking review or failed CI, toward the
     column's `onBlocking`), “Move to …”; during a run, “See the run” (or “Answer”) and “Stop the agent”. Clicking a stage
     with an agent opens the start panel (agent, model and mode collapsed to the project settings,
     instructions, or “Only move it”); clicking the current stage restarts its agent; a stage
     without an agent moves the ticket right away, with “Undo”. An agent still running on the
     ticket is stopped first (the panel says so). From a finished spec, clicking Dev approves and
     starts the dev in one click. On the API side, a single route: `POST …/tickets/:id/transition`.
   - _Rework_: from the Review tab, “Add to the dev instructions” copies a remark of the agent into
     the panel of the column it goes back to; “Send back” prefills the blocking remarks or the
     failed CI jobs. The agent gets them as rework instructions, fixes them on the same branch and
     updates the existing PR.
   - On the board, drag and drop keeps its behavior: it moves the ticket, and the column’s agent
     only starts if the project has auto-start.
4. **Isolation**: one `git worktree` per ticket, on the `ticket/<id>-<slug>` branch (slug frozen
   when the branch is created, see _Renaming_). Worktrees, and the previews’ Python virtualenvs
   (`previews/`), are cleaned up to free the disk:
   - an hour after a ticket reaches Done (`doneAt`; hourly check), or once it is archived, with no
     agent nor preview running, its worktree is removed, unless it holds
     uncommitted changes, then its virtualenv. The local branch stays: moving the ticket back
     recreates the worktree with its commits (from the remote branch if the local one is gone);
   - deleting a ticket stops its agents and preview, and removes its worktree, local branch and
     virtualenv, uncommitted changes included. The remote branch and the PR are not touched;
   - worktrees and virtualenvs left by tickets deleted before this cleanup existed go at the next
     check; deleting a project removes all of its virtualenvs;
   - before a worktree goes, the processes still running in it are stopped, and a folder git no
     longer knows (caches a dev server wrote after an earlier removal) goes too. A worktree that
     cannot be removed is reported on the system page without holding back the others.
   - Whatever an agent starts (a dev server in the background…) stops with it: at the end of an
     asynchronous run, or when the session of a synchronous one closes.
5. **Harnesses installed on demand**: the image ships no agent. On first launch, the onboarding
   has you choose, install and log in to a harness; others are added in the settings. Each harness
   (npm packages at pinned versions, see `apps/server/src/harnesses/versions.json`) is installed into
   `DATA_DIR/harnesses/<id>/` by `npm ci` from its committed lockfile
   (`apps/server/src/harnesses/locks/`: the same dependency tree everywhere, integrity checked), and its login to the provider happens in a terminal of the UI. An
   update installs next to the version in use, then switches to it: running agents keep the
   previous one, removed at the next startup. A failed update leaves the previous version in place
   and says so in the settings. A harness cannot be uninstalled while a project, an active run or
   an open conversation uses it. Same
   for `gh` and `glab` (last onboarding step, or Settings › Forges and CI): official binaries at
   pinned versions and SHA-256 checksums (`apps/server/src/dev-tools/versions.json`), installed into
   `DATA_DIR/tools/bin/` and added to the PATH of the server and the agents. A `gh` or `glab`
   already on the server is used as is; the settings warn when it is older than the version
   Kanbrigade installs (and is tested with). The settings show what each tool takes on the disk.
6. **Project tools**: a project can enable [mise](https://mise.jdx.dev). Before a dev or review
   agent, Kanbrigade then installs into `DATA_DIR/tools/mise/` the versions of Node, Python,
   Java… the repository asks for (`.nvmrc`, `.python-version`, `.tool-versions`, `mise.toml`), and
   mise’s shims go in front of the PATH of this project’s agents; harnesses written in JavaScript
   keep the server’s node. The pnpm, yarn or bun version declared by the `packageManager` field of
   `package.json` (which mise does not read) is given to it through `MISE_<TOOL>_VERSION`, for the
   install, the agents and the preview, unless the repository already pins it (`mise.toml`,
   `.tool-versions`). mise itself (binary and SHA-256 checksum pinned in
   `apps/server/src/dev-tools/versions.json`) is
   installed into `DATA_DIR/tools/bin/` with the first project that enables it, and is updated in
   Settings › Development tools. Its size there includes the tool versions it installed; “Clean
   up” runs `mise prune`, which removes those no checkout uses anymore (deleted worktrees),
   refused while a run or a preview is active.
   - _Android SDK_ (project option, Linux x64 server): command-line tools and Temurin JDK 17, at
     the versions and checksums pinned in `apps/server/src/dev-tools/versions.json` (JDK) and
     `apps/server/src/dev-tools/android-sdk.ts` (command-line tools), installed
     into `DATA_DIR/tools/android/`, licenses accepted. The project’s agents get `ANDROID_HOME` and
     `JAVA_HOME`, and Gradle downloads the project’s platforms and build-tools into the SDK. An
     update installs the JDK and command-line tools next to the versions in use, then switches the
     `jdk` and `sdk/cmdline-tools/latest` links: a running Gradle keeps the previous ones, removed
     at the next startup. No
     emulator: build and unit tests only. Gradle needs memory: plan for a container memory limit
     of 6g or more (`docker-compose.yml`).
   - _Dev agent APK_: the dev agent builds the debug APK before finishing. When it succeeds (or its
     synchronous session closes), Kanbrigade takes the APK built during the run in the worktree’s
     `build/outputs/apk/` (debug or universal first), copies it into `DATA_DIR/apks/` and serves it
     under a random link, as a QR code on the ticket page, like the CI ones (the most recent of the
     two wins). So no PR or CI is needed. The ticket page (with the build date) and the ticket card
     keep the latest APK whatever the ticket’s state, even done or with its PR merged.
7. **Commits and PRs** (Settings › Commits and PRs, overridable per project): author of the agents’
   commits (`GIT_AUTHOR_*` and `GIT_COMMITTER_*` in their environment; empty: the server’s git
   configuration), message format (Conventional Commits, gitmoji, both, or the repository’s) and
   language of the commits and of the PR title and description (English by default). The profiles
   that push the branch get the format and the language in their system prompt. Each user’s empty
   name and email are filled from the account of their forge token (GitHub first, then GitLab)
   whenever the tokens are checked (opening the settings, saving a token, a `gh`/`glab` login):
   GitHub’s profile name (or login) and public email (or the `<id>+<login>@users.noreply.github.com`
   address), GitLab’s name (or username) and commit, public or primary email. A value typed is never
   overwritten; a field cleared is filled again at the next check.
8. **Agent profiles** (Settings › Agents): what an agent does, whatever the column that starts it.
   A profile has a name, an id, an access to the repository (read only, read and commands, write:
   enforced by Kanbrigade's ACP permissions and by the harness's plan or read-only mode), the
   platform MCP tools it gets (`get_ticket` and `get_attachment` always; `ask_user`,
   `update_ticket`, `set_pull_request`, `submit_review` as chosen), whether it commits and pushes
   the branch (git conventions in its prompt, forge polling of its columns, APK of Android
   projects), a default harness and model, and its prompt: its role and its steps. Spec, Dev and
   Review are built in: they can be changed and reset, not deleted; a profile a project's column
   still starts cannot be deleted either. Each project sets the harness, the model and the prompt
   of the profiles of its workflow (Project settings › Agents); an empty prompt falls back to the
   profile's, then to the built-in default (shown in grey). Kanbrigade always adds to the system
   prompt the profile's MCP tools, how to ask questions depending on the mode, the language and,
   for the profiles that push, the commit conventions. The prompt is read at start: editing it does
   not change running runs. The former application prompts become the built-in profiles' prompts.
9. **Two modes**:
   - _asynchronous_: the harness driven over the [Agent Client Protocol](https://agentclientprotocol.com)
     (one ACP process per run). Permissions follow the profile's access (only the profiles that
     write modify the repository), questions come through `elicitation/create` (the harness’s native tool) or
     through `ask_user`, whose answer is sent on the next turn;
   - _synchronous_: the harness CLI in a tmux session, streamed to xterm.js (you can close the tab
     and reattach; on a phone, read-only log). The agent asks its questions in the conversation and
     the user answers them in the CLI. Quitting the CLI ends the run as a success: like an
     asynchronous agent, the ticket moves to its column's `onSuccess`.

   When starting from the ticket’s timeline, the panel lets you change the agent, the mode, the
   model (the harness’s list, or free input if it provides none) and add instructions; without a
   choice, the model is the project stage’s, then the application’s, then the harness default.
   The panel shows this default model before the start. The model of each run is shown on its page
   and in the ticket’s history (“harness default” when none was chosen).

10. **Platform MCP server** (`/mcp/<per-run token>`): `get_ticket`, `get_attachment`,
    `update_ticket`, `ask_user` (asynchronous only), `set_pull_request`, `submit_review`. All
    harnesses and both modes go through it: the ticket stays the single source of truth.
    - _External MCP servers_ (Settings › MCP servers, enabled per project): a catalog of servers
      (Jira, Sentry, docs, databases, Playwright…) over `http`, `sse` or `stdio` (a local command
      such as `npx …` or `uvx …`, run with the same rights as the agents’ shell), with their
      headers or environment variables. These values are secrets: the API returns them masked and
      sending the mask back keeps them unchanged. A server’s name (not `kanbrigade…`, reserved)
      can no longer change once saved. Each project chooses in its settings the roles that get each
      server (the profiles of its workflow and the chat agent; none by default); a server removed from the catalog
      disappears from the projects.
    - _Injection_: in asynchronous mode, the servers are added to `session/new` as well as to
      `session/resume` / `session/load` (a run resumed after a restart gets them back); a
      transport the harness does not advertise (`mcpCapabilities`) is skipped with a message in the
      thread, without failing the run. In synchronous mode, each CLI gets them in its own format,
      the secrets kept off the command line (which `ps` shows to every process): a file of the
      session given to `--mcp-config` (Claude) and `--additional-mcp-config @<file>` (Copilot),
      `-c mcp_servers.<name>.*` with the headers and variables read from the environment
      (`env_http_headers`, `env_vars`) for Codex (which does not support `sse`),
      `OPENCODE_CONFIG_CONTENT` (OpenCode). The session's environment reaches tmux through a file
      read then deleted, and its folder (private, in the system's temporary folder) goes when the
      CLI quits. The chat agent gets a change at its next session.
    - _Permissions_: the dev agent gets every tool. The spec, review and chat agents only call the
      tools of an external server (recognized by their name, `mcp__<server>__<tool>` or
      equivalent) if that server is flagged “Trusted for the read-only roles”; otherwise the call
      is denied and the thread says so. Of the harness's own tools they get those that read,
      search, think or fetch, plus questions and skills (a review also runs commands): a tool of
      no such kind (an MCP tool of a server not recognized, Claude's `NotebookEdit`) is denied.
11. **Queue**: `queued` runs in SQLite, with a limit of parallel agents. After a restart, a paused
    run resumes its session when its question is answered. The Runs tab and a run’s page show its
    estimated cost and its tokens (input ↓ / output ↑, with the input split into uncached, cache read
    and cache written, and the reasoning, in a tooltip), summed over all its turns, resumes
    included. They come from the harness in asynchronous mode (ACP `usage`); “—” in synchronous
    mode or when the harness does not provide them.
    - _Usage screen_ (“Usage” in the sidebar, `/usage`, API `GET /api/usage`): tokens and
      estimated cost of the runs **and of the chat**, over 7, 30 (default), 90 days or everything,
      for all projects or one (`?period=` and `?projectId=` in the URL). It shows summary tiles, a
      daily histogram (input/output), and tables by project, agent profile, model and the ten
      costliest tickets, each with its share. Days follow the browser’s time zone. Limits: only what
      the harness reports is counted (a run in synchronous mode or from a harness without `usage`
      has no tokens and is flagged as partial data); the input shown everywhere is the total sent to
      the model (uncached input + cache read + cache written, the harnesses report them apart), with
      the breakdown under the input tile; the histogram and the shares count that input plus the
      output, while the server still sorts the tables by uncached input and output; a run is dated
      by its start, a chat turn by its own time, but the chat only knows a conversation’s total
      cost, filed under the day of its last activity (an approximation); and the screen reads what is in the database, so deleting a project or a
      conversation removes its usage, and there is no separate history. It loads when opened and
      when the filters change, without live updates.
12. **Forge tracking** (Octokit, `@gitbeaker/rest`): by regular polling, no webhooks. For each
    ticket in Dev or Review, the server reads the PR/MR (found by its branch if the agent did not
    pass it), the state of the CI jobs and the artifacts. The first APK found in an artifact is
    extracted and served by Kanbrigade under a random link (`/api/apks/<token>/<file>.apk`), shown
    as a QR code on the ticket page. A merged PR moves the ticket to Done.
    - Tokens: settings, otherwise `GITHUB_TOKEN`/`GH_TOKEN` or `gh auth token`; `GITLAB_TOKEN` or
      the `glab` configuration. They need read access to PRs, checks and artifacts.
    - Self-hosted GitLab: enter the instance in the settings if its name does not contain
      “gitlab”.
    - QR code: enter the server address as seen from the phone (Settings › Mobile devices),
      otherwise it points to the browser’s address.
13. **Chat agent**: to prepare new features with an agent, before the board. It opens in a panel
    on the right of a project's pages (`c` key, Chat button of the board), on the Conversations
    page of every project (`/chat`, Conversations entry of the menu, Chat tab on a phone), or from
    a ticket page (Chat), which then attaches the ticket to the message. The menu shows how many
    conversations wait for your answer, and lists those waiting or answering, whatever their
    project, to get back to them in one click.
    - _What it can do_: read the code (without modifying or running anything, like the spec agent)
      and all the project’s tickets, create tickets and rewrite their title or body, and change
      the settings (see _Settings from the chat_). It only puts a
      ticket in the columns open to it (Backlog and Ready by default), where no agent starts by
      itself: you are the one who sends it further from the board.
    - _Up-to-date code_: the agent reads its own copy of the remote repository’s main branch
      (`worktrees/<project>/.chat`, a detached worktree on `origin/<branch>`), refreshed by a
      `git fetch` before each of its turns. The thread shows the commit read when it changes, and
      the agent is told that the code moved. The clone itself is not touched: its checked-out
      branch stays the cloned one, and it holds the tickets stored in `.kanban/`.
    - _Direct writes, with Undo_: the changes the agent makes in a row show up in the thread as one
      card, a line per ticket (column, changes of the description, which unfold), and the tickets
      light up on the board. “Undo” deletes the created ticket or puts back the previous title,
      body and column; it is refused if the ticket changed since (undo the more recent changes
      first). “Undo all” undoes the card’s changes still standing, the most recent first. The agent
      learns about the undos with your next message.
    - _Thread_: your messages, then each answer of the agent, where its consecutive tool calls fold
      into one line (“Read 8 items”, unfolded on click), its answered questions shrink to the
      question and your answer, and a “Copy” button copies its text. Days are separated.
    - _Conversations_: one per topic, kept in SQLite (the title is your first message), each in a
      project. The Conversations page lists those of every project in a side column (whole screen
      on a phone): pinned first, then today, yesterday, the last 7 days and older, or grouped by
      project (with a « + » to start one in that project); each line shows its project (a color
      per project, the same everywhere), whether the agent is answering or waiting for an answer,
      else the tickets it created or changed. A banner leads to the conversations waiting for
      your answer. A row of chips shows one project only; the search covers the titles and the
      messages (`/` focuses it), and filters keep the active chats or those with tickets. A new
      conversation starts in the project of the one shown (or of its section), and the project
      button of the input box moves it to another one before the first message. In the side
      panel, the title opens the project's list, recent chats first, with the same search.
      Each chat’s « ⋯ » menu renames it (in place), pins it, copies it as Markdown or deletes it.
    - _Agent and model_: one button in the input box. A new chat takes the agent and the model of
      the project’s Spec stage; before the first message, the button switches to another installed
      harness (tabs, or Tab) and picks the model (the harness’s list, searchable when it is long,
      or free input if it provides none). The agent is then fixed; the model can change during the
      chat: the agent restarts and resumes its session with the new model. The agent’s process
      stays open between two messages and stops after 15 minutes without a message; the next
      message resumes its session. Its questions show up in the thread, with their options.
    - _Citing a ticket or a project_: in the input, `#` suggests the project’s tickets, with their
      column, and `@` the other projects (arrows and Enter or Tab to pick, Escape to close); the
      « + » button of the input box starts a `#`. Cited tickets are attached
      to the message. A cited project stays in for the whole chat: the agent also reads its code
      (its own copy, `worktrees/<project>/.chat`, updated at every turn) and its tickets, and can
      create or change tickets there (always in the columns open to it, with Undo). The panel’s header
      lists the chat’s projects, and ticket cards show their project when it is not the chat’s.
      The agent can also read a project you did not cite (`project_code`): it then joins the chat.
    - _Settings from the chat_: the agent also sets Kanbrigade up, for the owner of the chat’s
      project and their projects (« add the Context7 MCP and enable it for this project’s dev »,
      « create a read-only _qa_ profile », « add a QA column between Review and Done »): the MCP
      catalog, the skill library (written in the chat or imported from a git repository), the
      agent profiles, the MCP servers and skills each role of a project gets, and a project’s
      workflow (columns, agents, `autoStart`, `onSuccess`, `onBlocking`, `chat`, entry and end
      columns, or a template). The changes go through the same checks as the settings pages (a
      built-in profile or one a column still launches stays; an invalid workflow is refused with
      its validation message), and the open settings pages and board follow them. When a removed
      column still holds tickets, the agent asks you where they go; they move there without
      starting any agent. It never reads a secret in clear (header and env values of the MCP
      servers come back masked, to it and in the thread) and never reaches the instance’s
      settings, the forge tokens, the accounts, the notifications, the git identity, nor another user’s
      settings. It cannot give itself an MCP server, nor change a server one of the projects gives
      to the chat agent: a stdio server’s command would run with its session, so only the user
      grants those, from the settings. Each change shows up in the change card with “Undo”, which puts the previous state
      back: a deleted MCP server or skill comes back with its roles in the projects, a workflow
      with its harnesses and the tickets it moved, back in their column. A deleted skill imported
      from git is imported again; one from a zip with other files than `SKILL.md` cannot be put
      back.
    - _MCP server_: `/mcp/chat/<per-conversation token>`, with `list_projects`, `project_code`,
      `list_tickets`, `get_ticket`, `get_attachment`, `create_ticket` and `update_ticket` (the
      ticket tools take a `project` parameter to target another project), and the settings tools:
      `list_mcp_servers`, `create_mcp_server`, `update_mcp_server`, `delete_mcp_server`,
      `list_skills`, `get_skill`, `create_skill`, `edit_skill`, `delete_skill`,
      `import_git_skills` (without `paths` it lists a repository’s skills, with them it imports
      them), `list_agent_profiles`, `create_agent_profile`, `update_agent_profile`,
      `delete_agent_profile`, `set_project_mcp_servers`, `set_project_skills`, `get_workflow`,
      `list_workflow_templates` and `set_workflow` (a whole workflow or a `template`, with
      `columnMoves` and `defaultAgents`); the project ones take the same `project` parameter.
14. **Preview**: the “Preview” button of a ticket page runs its application on the server, from its
    worktree, and shows it in the “Preview” page (`/p/<project>/tickets/<id>/preview`). No
    container and no domain: the application listens on a local port of the server, a headless
    Chromium opens it, and the page receives its screen (JPEG frames over WebSocket, DevTools
    protocol `Page.startScreencast`) and sends back mouse, touch and keyboard input.
    - _Types_ (Project settings › Preview): automatic detection, static site (served by
      Kanbrigade), Node.js (install and `dev`, `start` or `serve` script with the lockfile’s package
      manager), Python (virtualenv outside the worktree, then Django, Flask or FastAPI), PHP
      (`php -S`), or custom command. Application folder, install and start commands and port are
      set per project; empty: the type’s value. The server gets a free port in `$PORT`; if it
      ignores it (Vite), Kanbrigade takes the first local address it prints. With mise, the
      repository’s tool versions are installed first, including the `packageManager` one of
      `package.json`; Python and PHP need it, the image contains neither. A mise shim with no
      version for the application folder is ignored: pnpm or yarn then go through corepack,
      otherwise through `npx`. If the worktree already exists, a missing application folder or an
      unrecognized type is refused right away, with its reason; otherwise the error shows in the
      preview’s state.
    - _Environment files_ (Project settings › Preview): the untracked files the application needs
      to start (`.env`, `config.local.*`…), each with a path relative to the repository root (not
      to the application folder; no absolute path, no `..`, nothing under `.git`) and a content.
      At every start, before mise and the install command, Kanbrigade writes them in the ticket’s
      worktree (mode 600). Out of git: their exact paths go into the clone’s `info/exclude`, so
      they show up neither in `git status`, nor in the agents’ commits, nor in the ticket’s diff.
      A file already in the worktree (tracked, or created by an agent) is never overwritten; the
      Server tab says so. Only a file Kanbrigade wrote and nobody changed since is rewritten, with
      the current content. The content is a secret, like the MCP servers’ values: the API sends it
      back masked, and a masked content saved as is keeps the stored one.
    - _Page_: address bar, back, forward, reload; Computer or Phone mode (mobile emulation: size,
      user agent and touch events; always on on a phone, with a Keyboard button); Console (the
      page’s console and errors) and Server (commands’ output) tabs. A single page shows a preview:
      opening it elsewhere takes it over.
    - _Browser_: `chrome-headless-shell` from Chrome for Testing (version and checksum pinned in
      `apps/server/src/dev-tools/versions.json`), installed into `DATA_DIR/tools/chromium/` with the
      first preview, or a Chrome on the server (`CHROME_PATH`, otherwise `chromium` from the PATH).
      An update installs next to the version in use and switches the `tools/chromium` link; the
      running browser stops once its last preview closes, and the next one starts the new version.
      A single process, driven over `--remote-debugging-pipe` (no port), with one context per
      preview; it stops two minutes after the last one. It reaches neither Kanbrigade’s port nor
      private addresses (other containers): pages and script requests to them are blocked and
      reported in the console.
    - _Limits_: three previews at a time (the oldest one stops), stopped after 30 min with nobody
      watching, when the ticket moves to Done and when the server restarts. Rendering follows the
      bandwidth (5 to 15 frames per second): fine to test a UI, not to judge an animation. No
      sound, no file upload, no DevTools.
15. **Notifications** (Settings › Notifications): Web Push, with no outside service to set up.
    Each user turns them on per device (“Turn on for this device”: the browser asks for the
    permission), on the phone where the PWA is installed as on a computer, and picks the events:
    agent questions, PRs created or merged, failed CI, ready APKs, finished reviews and,
    optionally, tickets that change column (not their edits). A notification goes to the devices
    of the project’s owner, in their language, and opens the ticket’s page when clicked (in the
    open app if there is one). The section lists the user’s devices (with this one marked) to
    remove one, and sends a test notification. The server signs its messages with VAPID keys
    generated at the first start (`DATA_DIR/vapid.json`: keep it, the subscriptions depend on
    it) and drops a device whose subscription expired; logging out removes this browser’s
    subscription. Needs HTTPS (or localhost) and, on iPhone and iPad, iOS 16.4 or later with
    Kanbrigade added to the home screen; the content is end-to-end encrypted up to the browser,
    the push services (Google, Mozilla, Apple) only relay it. `VAPID_SUBJECT` sets the contact
    the push services get (an `https:` URL or a `mailto:` address; default: the server address
    from the phone if it is HTTPS, else the project’s page). Only the production build has the
    service worker: notifications do not work with `pnpm dev`.
16. **Dark mode**: Settings › Language and appearance, either System (default, follows the
    device), Light or Dark. The choice is stored per browser (`localStorage`), with no server
    setting.
17. **Language** (Settings › Language and appearance): French or English (default). A single
    setting, stored on the server (`language` of `/api/settings`), for the UI and the agents: it
    applies right away to the whole UI (labels, dates, durations, amounts, file sizes) and to the
    next runs and chat turns (system prompts, initial prompt, resume, rework and CI fix
    instructions), without changing a running run. The agents write the spec, their questions and
    their summaries in this language; the language of commits and PRs stays the one of Settings ›
    Commits and PRs. What the platform writes in the threads of runs and conversations (statuses,
    setup failures, stop and interruption summaries) follows it too, as soon as it changes. Before
    the settings are loaded, the UI uses the last language known to this browser, otherwise the
    browser’s own (`fr*`: French, otherwise English). The API answers its errors as codes
    (`{ error, code, params }`: `error` is the English text, for scripts and logs), and so do the
    previews’ status and browser messages and the forge errors: the UI translates them. What
    only the agents read (MCP tool descriptions and results) is in English.
18. **Skill library** (Settings › Skills): skills in the [Agent Skills](https://agentskills.io)
    format, a folder with a `SKILL.md` (`name` and `description` frontmatter) and its scripts or
    resources, stored in `DATA_DIR/skills/<name>/` (in the multi-user mode, each user has their
    own library, in `DATA_DIR/users/<user>/skills/<name>/`; the first admin keeps
    `DATA_DIR/skills/`). The name (lowercase letters, digits and hyphens, 64 characters maximum)
    is unique in a library; name and description are only read from the
    `SKILL.md`, SQLite (`skills` table) keeps the origin and the dates. Skills committed to a
    repository already work, since the agent runs in the worktree.
    - _Enabling_ (Project settings › Skills): for each skill of the library, the roles that get it
      (the profiles of its workflow and the chat agent), none by default. A skill deleted from the library disappears from
      the projects.
    - _Installation_: before each run (asynchronous or synchronous), Kanbrigade removes from the
      worktree the previous role’s skills then copies the role’s, into the folder the run’s harness
      reads: `.claude/skills/` (Claude Code), `.agents/skills/` (Codex), `.opencode/skills/`
      (OpenCode), `.github/skills/` (Copilot). For the chat agent, they go into its copy of the
      code after each sync (the other harnesses’ folders stay there, since the copy is shared by
      the chats). The four harnesses discover these folders on their own: nothing is added to the
      system prompt.
    - _Out of git_: the installed paths go into the clone’s `info/exclude` (shared by its
      worktrees, hence exact paths), and the list of installed skills into the worktree’s own git
      folder: they show up neither in `git status`, nor in the dev agent’s commits, nor in the
      ticket’s diff.
    - A skill of the same name already present in a folder the harness reads (committed to the
      repository) is never overwritten: the repository’s one wins, and the run’s thread says so.
    - _Git_: URL, ref (branch, tag or commit; empty: default branch) and optional folder (for
      example `https://github.com/anthropics/skills`, folder `skills/pdf`). Kanbrigade fetches the
      repository (`git fetch --depth 1`), lists the `SKILL.md` files found under the folder and
      imports the checked ones. “Update” fetches the same folder at the same ref again. Private
      GitHub and GitLab repositories go through the tokens of Settings › Forges and CI (then the
      environment, then `gh`/`glab`). Symbolic links are not copied.
    - _Zip_: an archive of 20 MB at most (50 MB and 2,000 files once extracted), in which each
      folder with a `SKILL.md` becomes a skill. An archive with an absolute path, a `..` segment
      or a symbolic link is refused entirely.
    - _Editor_: create a skill or edit its `SKILL.md` (the other files stay). The `name` does not
      change (delete and recreate to rename). A skill imported from git becomes local once edited:
      it no longer updates from the repository.
    - A `SKILL.md` without frontmatter, or without a valid `name` or `description`, is refused with
      its reason; so is a name already taken. API: `/api/skills` (list, detail, editor `POST`,
      `PUT`, `DELETE`, `git/scan`, `git`, `zip`, `<name>/update`), `skill.updated` and
      `skill.deleted` events.
19. **System page** (Application › System, `/system`; on a phone, from the settings): the state of
    the platform, refreshed every 15 s while the page is open.
    - _Volumes_: used and free space of `DATA_DIR`'s filesystem, and of `tools/`'s when it is its
      own volume; an alert shows from 80% (red from 90%), with forge polling and
      worktree cleanup failures.
    - _Storage_: `DATA_DIR` by category (worktrees, tools, clones, harnesses, previews, home
      folder, other) and by project (clone, worktrees, previews, APKs), plus the largest worktrees
      and why each one is still there. Measuring walks the whole tree with `du` (seconds on a big
      volume): it runs the first time the page opens, then only on “Measure again”, and the result
      is kept in memory until the next restart.
    - In multi-user mode, _By project_ and the largest worktrees show each project's owner, and only
      the admin's own projects and tickets link to their board (another user's board stays out of
      reach). _By user_ sums each user's projects (count, clone, worktrees, previews, APKs, total,
      reclaimable) and shows their current activity (runs running, queued and waiting for an
      answer, active previews, open chats) and their total number of runs since the start (the
      _Runs_ figure of the usage page over _All_), the activity even before the first scan.
    - _Reclaimable_ and _Clean up…_: the worktrees of done tickets the hourly cleanup has not removed
      yet (less than an hour in Done, or uncommitted changes) and those of deleted tickets.
      _Clean up…_ removes them right away, uncommitted changes included, with their virtualenvs; the
      branches stay.
    - _Installed tools_: installed and pinned version, size and state of the harnesses, forge CLIs
      and dev tools. _Activity_: run queue, open chat sessions, previews, preview browser, last and
      next forge polling and worktree cleanup. _Technical details_: version and commit (the
      `KANBRIGADE_VERSION` and `KANBRIGADE_COMMIT` build arguments of the image, set by the publish
      workflow), Node.js, platform, memory, load, folders, database size and last migration.
      _Copy diagnostics_ copies all of it as JSON.
    - API: `GET /api/system`, `POST /api/system/scan`, `POST /api/system/projects/<id>/cleanup`.

## Authentication

By default Kanbrigade is **single-user**: no login, every request is the implicit `default`
user. Only expose it on the local network or behind an authenticated reverse proxy: the UI starts
agents that run code.

In this mode Kanbrigade only answers the host names it is meant to be reached at, against DNS
rebinding (a site of an attacker whose name points at Kanbrigade's address would otherwise read the
API from the visitor's browser): `localhost`, the IP addresses, the host of the public address
(Settings) and the comma-separated names of `ALLOWED_HOSTS` (say `kanban.lan`; `*` accepts any).
Behind a reverse proxy, it must forward the `Host` of the request (Traefik and Caddy do by default).

`MULTI_USER=true` turns on the **multi-user mode**: every user logs in through an **OpenID
Connect SSO** (Authelia, Authentik, Keycloak, Zitadel, Google…), with the authorization code flow
and PKCE. Register Kanbrigade in the SSO as a client with the redirect URI
`https://<kanbrigade>/api/auth/callback` (and `https://<kanbrigade>/` as post-logout redirect URI
if the SSO supports the RP-initiated logout), then set:

| Variable                 | Default                                       | Role                                                                                                 |
| ------------------------ | --------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `MULTI_USER`             | unset                                         | `true`: multi-user mode                                                                              |
| `OIDC_ISSUER`            | required                                      | Issuer URL (its `/.well-known/openid-configuration` is read at the first login)                      |
| `OIDC_CLIENT_ID`         | required                                      | Client id                                                                                            |
| `OIDC_CLIENT_SECRET`     | empty                                         | Client secret; empty: public client                                                                  |
| `OIDC_TOKEN_AUTH_METHOD` | `client_secret_basic` (`none` without secret) | Or `client_secret_post`, as registered in the SSO                                                    |
| `OIDC_REDIRECT_URI`      | required                                      | `https://<kanbrigade>/api/auth/callback`, as the browser sees it                                     |
| `OIDC_SCOPES`            | `openid profile email groups`                 | Scopes asked for                                                                                     |
| `OIDC_GROUPS_CLAIM`      | `groups`                                      | Claim of the groups: a dotted path for nested ones (Keycloak: `realm_access.roles`)                  |
| `OIDC_ADMIN_GROUP`       | `admins`                                      | Members of this group are administrators                                                             |
| `OIDC_ALLOWED_GROUPS`    | empty                                         | Comma-separated: only their members (and the admins) may log in; empty: anyone the SSO authenticates |

- Users are created at their first login, identified by the issuer and the subject of their ID
  token. Their name, email and role (member of `OIDC_ADMIN_GROUP` or not) follow the SSO at each
  login; the groups come from the ID token or the userinfo endpoint.
- The session is an HTTP-only `SameSite=Lax` cookie (`Secure` over HTTPS) valid for 7 days, stored
  hashed in SQLite; logging in again is a redirect as long as the SSO's session lives. Logging out
  (Settings › Access) closes it, and the SSO's session too if it has an `end_session_endpoint`.
- Behind the login: `/api` (OpenAPI documentation included) and the WebSockets (`/ws…`). Left
  open: `/api/health`, `/api/auth/*`, the APK links of the QR codes (`/api/apks/<token>/…`, the
  random token is the key), the interface's files (it shows the login screen) and the MCP servers
  (`/mcp/…`, authenticated by their per-run or per-conversation token).
- With an SSO that anyone can log in to (Google, GitHub…), set `OIDC_ALLOWED_GROUPS`, or restrict
  the client in the SSO.
- **Each user has their own projects**, and with them their tickets, runs, questions, chat
  conversations, previews, APKs, PR tracking and usage. Another user's project answers 404 like a
  missing one, from the API as from the WebSockets, and the event stream (`/ws`) only carries the
  events of the user's projects, of their skill library and of the instance's tools. The chat agent only
  reaches the projects of the conversation's owner (`list_projects`, `project_code`, `@project`).
  Project ids stay unique across users (they name the clone and worktree folders): a project
  named like another user's gets a suffix (`carnet-2`).
- A project clones a **remote repository** (`https://`, `ssh://`, `git://` or `user@host:path`): a
  path of the server (`/data/…`, `file://`) would reach the clone or the worktree of another user.
- **Projects from before the multi-user mode** belong to the implicit `default` user: the first
  admin to log in takes it over, and with it these projects.
- The System page (every user's projects, the server's disk) is for the admins only.
- **Each user has their own settings**: language, harness models, forge tokens and GitLab
  instance, git identity and conventions, agent profiles, MCP server catalog, notifications
  (their devices and events), and their own skill library. A project's agents (runs and chat) start with its
  owner's, and the notifications of a project go to its owner. The **instance's settings**
  (agents in parallel, CI polling, server address from the phone) are shared: everyone reads
  them, only the admins change them (`INSTANCE_SETTING_KEYS`; the settings page shows them
  read-only to the others).
- **Each user has their own harness and forge accounts**, in their own HOME,
  `DATA_DIR/users/<user>/home` (the first admin keeps the server's, with the logins made before
  the multi-user mode). Every process run for a user gets it (`accounts/accounts.ts`): agents
  and chat of their projects, harness and `gh`/`glab` logins and checks, clones and fetches,
  skill imports from git, previews; with their XDG folders and git's credential helpers for
  their GitLab instance. The PR tracking, the repository list and the token status use the
  project owner's tokens and CLI logins. The server's own `GITHUB_TOKEN`, `GITLAB_TOKEN` and
  provider keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`…) only serve the first admin: they are
  emptied for the other users' processes. Gradle's cache stays shared.
- Still shared by every user: the installed tools (harnesses, `gh`, `glab`, mise, Android SDK,
  Chromium). **Only the admins install, update and remove them**; every user logs their own
  account in. A project enabling mise or the Android SDK still installs it with its first agent.
- **Administration** (Users page, admins only): the users with their role, projects and last
  activity (the last login shows in the tooltip). Since the accounts come from the SSO, an admin can **disable** a user (login refused,
  sessions closed, agents stopped, queued runs held; projects and settings kept) and enable
  them again, or **delete** them with everything they own: projects and their files, settings,
  skills, HOME with their harness and forge logins (their repositories on the forges are not
  touched). An admin can neither disable nor delete their own account, and the account taken
  over from the single-user mode cannot be deleted.
- **Agents in parallel per user** (Settings › Harnesses, instance setting `maxRunsPerUser`):
  within the instance's limit, so that one user does not take the whole queue; 0: no limit per
  user.
- **Limit**: every process still runs as the server's system user. The accounts are kept apart,
  but a user's agent, which runs code, can read the files of another user (HOME, worktrees):
  the multi-user mode suits a team that trusts each other, not strangers.

## Server requirements

The agents use the credentials and tools of the user running the server:

- `npm` and access to the npm registry, to install the harnesses;
- a git identity: Settings › Commits and PRs, filled from the forge account of the GitHub or GitLab
  token, otherwise `git config --global user.name/user.email`;
- `gh` or `glab` logged in (Settings › Forges and CI): the dev agent opens the PRs with it, and
  git uses it to clone and push. There is no SSH key: SSH URLs of github.com and of the GitLab
  instance are switched to HTTPS;
- `tmux` for the synchronous mode;
- for the preview outside Docker, Chrome’s libraries (the image contains them). On Ubuntu 24.04:
  `sudo apt install libnss3 libasound2t64`; on Debian 12 or a minimal install, the full list is in
  the `Dockerfile`;
- with mise, `libatomic1` (the image contains it): pnpm installed by mise needs it.

In Docker, `HOME` points to `/data/home`: all of this lives in the volume, with the harnesses,
`gh`, `glab` and their credentials. They are installed and logged in from the UI (onboarding,
Settings › Harnesses, Settings › Forges and CI, Settings › Commits and PRs). For the rest:
`docker compose exec kanbrigade …`.

The agents, their tmux sessions and the previews only inherit a list of the server's variables
(`PATH`, `HOME`, locale, proxies and certificates, `MISE_*`, `GIT_*`, the Java and Android
ones, and the providers' and forges' keys and folders: `ANTHROPIC_*`, `CLAUDE_*`, `OPENAI_*`,
`CODEX_*`, `OPENCODE_*`, `COPILOT_*`, `GH_*`, `GITHUB_*`, `GLAB_*`, `GITLAB_*`), not the rest
of its environment. `AGENT_ENV` adds names or prefixes ending with `*`, comma-separated (say
`AWS_*,GOOGLE_APPLICATION_CREDENTIALS` for Claude on Bedrock or Vertex).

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

## Data

Everything lives in `DATA_DIR` (`./data` in dev, `/data` volume in Docker): `kanbrigade.db`
(SQLite), `projects/<project>/tickets/` (and their attachments in `attachments/<id>/`),
`vapid.json` (Web Push keys), `repos/<project>/`, `worktrees/<project>/ticket-<id>-<slug>/` (and `worktrees/<project>/.chat/`,
the chat agent’s copy of the code), `apks/<project>/` (latest APK of each ticket), `skills/<name>/`
(skill library), `users/<user>/skills/<name>/` and `users/<user>/home/` (the other users' libraries
and HOME, with their harness and forge logins), `harnesses/`, `tools/bin/` (`gh`, `glab`, `mise`), `tools/mise/` (tool versions
installed by mise and their shims), `tools/android/` (Android SDK and JDK), `tools/chromium/`
(preview browser), `previews/` (Python virtualenvs of the previews). In Docker, `tools/` can be
a separate volume (`kanbrigade-tools` in `docker-compose.yml`). Gradle’s cache is in `HOME`
(`~/.gradle`).

## Docker

[`docker-compose.yml`](docker-compose.yml) is the reference deployment: copy it, adjust it (port,
`ALLOWED_HOSTS` or the multi-user mode, memory limit, volumes), then:

```sh
docker compose up -d
```

The image is published on GitHub Container Registry, `ghcr.io/matthieutinnes/kanbrigade`:

| Tag      | Image                                                                     |
| -------- | ------------------------------------------------------------------------- |
| `latest` | last release                                                              |
| `x.y.z`  | a given release (the GitHub releases list their changes)                  |
| `main`   | last commit on `main`, untested beyond the CI (`main-<sha>`: a given one) |

The port is bound to `127.0.0.1`: put a reverse proxy in front (it must forward the `Host` of the
request and the WebSockets), with its domain in `ALLOWED_HOSTS`, or drop `127.0.0.1:` to reach it
from the network. In single-user mode the reverse proxy must authenticate (see
[Authentication](#authentication)). Updating is pulling the image again
(`docker compose pull && docker compose up -d`): migrations are applied at startup.

A single image: Fastify serves the Vue build. It runs as `node` (uid 1000), with everything in the
`/data` volume (see [Data](#data)). It contains Chromium’s system libraries and fonts (about
40 MB); the browser itself is installed with the first preview. To build it from source:
`docker build -t kanbrigade .`, then `image: kanbrigade` in the compose file.

## Not done yet

- Merging the PR from Kanbrigade (“Approve and merge”): merge on the forge.
- Per-user system isolation of the agents in the multi-user mode (system user or container per
  user).
- Mobile pairing by QR code and tokens.
- Container isolation (dockerode + socket proxy).
- Automatic commit of the tickets stored in `.kanban/`.
