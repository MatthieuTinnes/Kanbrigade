# Authentication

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
  (their devices, webhooks and events), and their own skill library. A project's agents (runs and chat) start with its
  owner's, and the notifications of a project go to its owner. The **instance's settings**
  (agents in parallel, CI polling, web address of the application) are shared: everyone reads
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
