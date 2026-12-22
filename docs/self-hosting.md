# Self-hosting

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
[Authentication](authentication.md)). Updating is pulling the image again
(`docker compose pull && docker compose up -d`): migrations are applied at startup.

A single image: Fastify serves the Vue build. It runs as `node` (uid 1000), with everything in the
`/data` volume (see [Data](#data)). It contains Chromium’s system libraries and fonts (about
40 MB); the browser itself is installed with the first preview. To build it from source:
`docker build -t kanbrigade .`, then `image: kanbrigade` in the compose file.

## Server requirements

The agents use the credentials and tools of the user running the server:

- `npm` and access to the npm registry, to install the harnesses;
- a git identity: Settings › Commits and PRs, filled from the forge account of the GitHub or GitLab
  token, otherwise `git config --global user.name/user.email`;
- `gh` or `glab` logged in (Settings › Forges and CI): the dev agent opens the PRs with it, and
  git uses it to clone and push. There is no SSH key: SSH URLs of github.com and of the GitLab
  instance are switched to HTTPS;
- for the automations that comment, review, push or merge, a forge token with the rights to: on
  GitHub, the `repo` scope of a classic token, or a fine-grained token with Contents, Issues and
  Pull requests in read and write, and Checks and Commit statuses in read; on GitLab, the `api`
  scope and a role allowed to push and merge. They act under the account of that token;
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
