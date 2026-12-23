# Features

The functional reference of Kanbrigade: what each part of the application does, and how. The
[README](../README.md) gives the overview, [self-hosting.md](self-hosting.md) the deployment and
[authentication.md](authentication.md) the multi-user mode.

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
   settings. Removing a column that holds tickets asks where they go (`columnMoves` of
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
     with an agent opens the start panel (agent, model, effort and mode collapsed to the project
     settings,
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
   projects), a default harness, model and reasoning effort, and its prompt: its role and its
   steps. Seven are built in: Spec, Dev, Review, Docs (updates the documentation on the ticket's
   branch), Security audit, PR reviewer (reads pull requests from outside, runs nothing) and
   Analyst (reads the repository and reports). They can be changed and reset, not deleted; one a
   library lacks joins it with the harness and the model of the others when they all share the
   same. The page counts the columns and the automations (switched off or not) that launch each
   profile: one still in use cannot be deleted either. Each project sets
   the harness, the model, the effort and the prompt of the profiles of its workflow (Project
   settings › Agents); an empty prompt falls back to the profile's, then to the built-in default (shown in grey). Kanbrigade always adds to the system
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
   model (the harness’s list, or free input if it provides none), the effort and add
   instructions; without a choice, the model is the project stage’s, then the application’s, then
   the harness default. The panel shows this default model before the start. The model of each run
   is shown on its page and in the ticket’s history (“harness default” when none was chosen).

   _Reasoning effort_: how much the model thinks before answering, from `none` to `max` (the
   levels each harness takes: Claude `low` to `max`, Codex `none` to `xhigh`, OpenCode and Copilot
   all of them). It is set like the model: per harness in Settings › Harnesses, per profile, per
   project stage and at the start of a run, each level falling back to the next one, then to the
   model's default. Claude, Codex and OpenCode get it over ACP (the session option of category
   `thought_level`), after the model, since the levels on offer depend on it: a level the model
   does not offer is skipped with a line in the thread. Copilot takes it at launch
   (`--reasoning-effort`). In synchronous mode it goes on the CLI's command line (Claude
   `--effort`, Codex `model_reasoning_effort`, Copilot `--reasoning-effort`); OpenCode's TUI takes
   none. The effort of a run is shown next to its model.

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
    - QR code: enter the web address of the application (Settings › Web address),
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
    - _Agent, model and effort_: one button in the input box. A new chat takes the agent, the
      model and the effort of the project’s Spec stage; before the first message, the button
      switches to another installed harness (tabs, or Tab) and picks the model (the harness’s
      list, searchable when it is long, or free input if it provides none) and the effort (← and →).
      The agent is then fixed; the model and the effort can change during the chat: the agent
      restarts and resumes its session with them. The agent’s process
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
      columns, or a template) and automations. The changes go through the same checks as the settings pages (a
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
    - _Automations from the chat_: the agent lists, creates, changes and deletes the automations of
      a project (« every Monday, audit the dependencies »), with the checks of the form. It never
      switches one on: an automation launches agents, pushes and merges with nobody watching, so
      whatever the agent writes is saved switched off, even in an automation that was on, until you
      read it and switch it on. “Undo” puts it back as it was, on if it was. The main switch of the
      project, the launches and the merges to approve stay out of its reach.
    - _MCP server_: `/mcp/chat/<per-conversation token>`, with `list_projects`, `project_code`,
      `list_tickets`, `get_ticket`, `get_attachment`, `create_ticket` and `update_ticket` (the
      ticket tools take a `project` parameter to target another project), and the settings tools:
      `list_mcp_servers`, `create_mcp_server`, `update_mcp_server`, `delete_mcp_server`,
      `list_skills`, `get_skill`, `create_skill`, `edit_skill`, `delete_skill`,
      `import_git_skills` (without `paths` it lists a repository’s skills, with them it imports
      them), `list_agent_profiles`, `create_agent_profile`, `update_agent_profile`,
      `delete_agent_profile`, `set_project_mcp_servers`, `set_project_skills`, `get_workflow`,
      `list_workflow_templates`, `set_workflow` (a whole workflow or a `template`, with
      `columnMoves` and `defaultAgents`), `list_automations`, `create_automation`,
      `update_automation` and `delete_automation`; the project ones take the same `project` parameter.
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
15. **Notifications** (Settings › Notifications): Web Push, with no outside service to set up,
    and webhooks to Gotify, ntfy, Discord, Slack, Microsoft Teams, Telegram or any other service.
    Each user turns them on per device (“Turn on for this device”: the browser asks for the
    permission), on the phone where the PWA is installed as on a computer, and picks the events:
    agent questions, PRs created or merged, failed CI, ready APKs, finished reviews, automations
    (a merge to approve or done, a failure, the first daily limit reached) and, optionally,
    tickets that change column (not their edits). An automation can replace these choices with its
    own (see _Automations_). A notification goes to the devices
    of the project’s owner, in their language, and opens the ticket’s page when clicked (in the
    open app if there is one). The section lists the user’s devices (with this one marked) to
    remove one, and sends a test notification. The server signs its messages with VAPID keys
    generated at the first start (`DATA_DIR/vapid.json`: keep it, the subscriptions depend on
    it) and drops a device whose subscription expired; logging out removes this browser’s
    subscription. Needs HTTPS (or localhost) and, on iPhone and iPad, iOS 16.4 or later with
    Kanbrigade added to the home screen; the content is end-to-end encrypted up to the browser,
    the push services (Google, Mozilla, Apple) only relay it. `VAPID_SUBJECT` sets the contact
    the push services get (an `https:` URL or a `mailto:` address; default: the web address
    of the application if it is HTTPS, else the project’s page). Only the production build has the
    service worker: Web Push does not work with `pnpm dev`.
    - _Webhooks_: each user also adds the services that get the same events, in the same
      language: a **Gotify** server (its address and an application's token), an **ntfy** topic
      (its address, `https://ntfy.sh/<topic>` or a self-hosted server's, and an access token if
      it is protected), a **Discord** channel (its webhook's URL; `?thread_id=` posts in a
      thread), a **Slack** channel (the URL of an app's incoming webhook), a **Microsoft Teams**
      channel (the URL of a webhook of the Workflows app; Microsoft retired those of the Office
      365 connectors in May 2026, they are refused) or a **Telegram** chat (a bot's token and the
      chat's id, or a public channel's `@name`). “Test” sends a notification and shows the
      service's error; for Teams, it only tells that the workflow was triggered. A message links
      to its page when the web address of the application (Settings › Web address) is set, and
      is cut at 1000 characters. The server sends it once, without retrying: a failure is only logged.
      Private addresses are accepted, for a service on the same network. The secrets (tokens, the
      end of the Discord URL, the Slack, Teams and custom addresses past the host, header values)
      are stored in the database and never sent back to the browser. Unlike Web Push, the service
      reads the content in clear.
    - _Custom webhook_: any service that takes a JSON `POST` request (Mattermost, n8n, Home
      Assistant…): its address, HTTP headers and a JSON body where `{{title}}`, `{{message}}` and
      `{{url}}` (empty without a web address) are replaced in the texts, whatever characters
      they hold. By default, the body has these three fields; for Mattermost:
      `{"text": "{{title}}\n{{message}}\n{{url}}"}`.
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
20. **Automations** (Project › Automations, `/p/<project>/automations`, under the board in the
    side menu): _when_ something happens, _do_ something, with or without a ticket. Everything acts
    with the settings and the forge account of the project's owner.
    - _Page_: the main switch of the project (off: nothing triggers and nothing merges, the running
      agents finish), “Your turn” (merges to approve, agents' questions), what is in progress, the
      automations with a sentence that sums each one up, and the journal. The badge of the menu
      counts what waits for the user.
    - _Every project_ (All projects › Automations, `/automations`; on a phone, from the projects
      page): the merges to approve and the questions of every project, what is in progress, the next
      dates of the schedules, the automations with their switch and their executions of the day, and
      the journals as one (the latest 100 lines). The automations are grouped by project, with its
      main switch and the state of its forge, or by trigger, and filtered by project and by state
      (on, off, failing). Creating or changing one opens the form of its project. The badge of the
      menu counts what waits for the user in every project.
    - _Form_: one form for every automation. The templates (answer an issue, review the pull
      requests, repair the CI, merge or repair the dependency bumps, weekly audit, prepare for
      the breaking changes of a GitHub release, on request) only fill it in. A choice that cannot be combined says why, and the server checks the same rules
      again. _Preview_ lists the current items that
      match, or the next three dates, without launching anything; a saved automation can be launched
      by hand on one of them.
    - _Triggers_: schedule (daily, weekly, monthly or cron, in a time zone), issue (opened or
      labelled), pull request (opened, new commits), CI finished (every check of the latest commit
      is over; a pull request without CI triggers nothing), comment (contains the call word,
      `/kanbrigade` by default, and comes from an allowed account), RSS feed (a new article, see
      below). The pull request filters
      (authors, labels, target and source branches, changed files, level of the dependency update,
      read from the title and the description) also apply to the CI. Drafts, forks and, unless the box is ticked, the pull requests of the
      tickets are left out. The forge is read every `ciPollMinutes` (2 minutes by default), so the
      reaction is not immediate. Enabling an automation, or changing its trigger, never handles
      what already exists; what happened on the forge while Kanbrigade was stopped is caught up,
      except the dates of a schedule, which the journal reports as missed.
    - _RSS feeds_: an RSS or Atom feed at an `http://` or `https://` address, private ones included
      (a self-hosted reader), with the account in the address if it needs one
      (`https://user:password@…`). It is read every 15 minutes, or right away with _Check now_, and
      needs no forge. Each new article triggers once, even if it is edited later; the keywords
      (whole words or phrases, in the title or the text) and the excluded ones filter them. The
      instructions can use its title, text (without its HTML), author, link and date. A feed that
      does not answer is reported on its automation, and read again later. The releases of a GitHub
      repository have one, `https://github.com/<owner>/<repo>/releases.atom`: the _Prepare for
      breaking changes_ template follows it with the keyword “breaking changes” and has an agent
      open a pull request that adapts the code. It ticks the trust in the events from outside, and
      needs a forge; its feed is an example, to replace with the one of the dependency to follow.
    - _Actions_: launch an agent (a report, a new pull request, a push to the pull request, or for a
      comment one or the other depending on where it was written), review the pull request (never an
      approval on the forge), or merge it. A merge needs a passed CI on the latest commit, no draft,
      no conflict and no blocking remark in Kanbrigade's latest review; it asks for an approval
      always, only if Kanbrigade changed the pull request, or never. It names the commit it checked,
      so the forge refuses it if another one arrived.
    - _Ticket_: none (the run shows on the page of its execution and in the runs), created right
      away (the board takes over with the agent of its column; `source` in the frontmatter links the
      issue or the pull request), or left to the agent (it may call `create_ticket`, up to a
      maximum, in a column that starts no agent). A pull request that already has a ticket never
      gets a second one: the run joins it, or the ticket moves.
    - _Trust_: an event is trusted if it comes from a schedule, an allowed commenter, an author named
      in the filter, or a label set on an issue. Any other is external, and so is every article of a
      feed: its agent only reads, with a
      profile that runs no command, its ticket lands in a column that starts no agent, and its merge
      always asks for an approval. The server checks this when saving, when the event arrives and
      again before each launch, since columns and profiles change.
      _Trust the events from outside_, a box of the form unticked by default, lifts these limits
      for one automation: its events are handled like those of the project, so a text written by a
      stranger may lead an agent to run commands or push code. Keep it for sources you trust. The
      pull requests of forks and the comments of the accounts not allowed stay left out, and the
      agent is still told that the text comes from outside. The chat agent cannot tick it.
    - _Limits_: executions per day (10), attempts per pull request without a new commit from outside
      Kanbrigade (2), one agent at a time per issue or pull request. What a limit sets aside is
      in the journal (the project's last 500 lines), with its reason, and can be launched by hand.
    - Kanbrigade signs what it posts with a hidden marker, since it may use the user's own account:
      comments that carry it never trigger anything.
    - _Runs without a ticket_ work in their own worktree (`pr-<n>` for a pull request, `auto-<id>`
      otherwise), removed after the execution.
    - API: `/api/projects/<id>/automations` (rules, `settings`, `status`, `preview`, `poll`,
      `executions`, `journal`).
    - _Notifications_: each automation follows the user's settings (Settings › Notifications; the
      default), chooses its own moments, or sends nothing. Its own choices replace the settings,
      even when these are off, for all its executions cause: a merge to approve, a question of the
      agent, a result (report, review, pull request, push, ticket or merge), a failure, the first
      daily limit reached. A result is only notified by choice, merges aside; the weekly audit
      and breaking changes templates choose it. A review or a merge on the pull request of a ticket is then told once,
      by the automation. With a ticket created right away, the result is that ticket: what follows
      is up to the settings. A change also applies to the executions in progress. Every device
      and webhook of the project's owner gets them.
