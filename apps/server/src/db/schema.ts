import {
  DEFAULT_AUTOMATION_SETTINGS,
  DEFAULT_USER_ID,
  DEFAULT_WORKFLOW,
  type AgentPrompts,
  type AutomationInput,
  type AutomationSettings,
  type ChatQuestion,
  type ChatSettingsAction,
  type ChatTicketAction,
  type DefaultAgents,
  type ErrorInfo,
  type ExecutionState,
  type HarnessId,
  type JournalOutcome,
  type McpActivations,
  type McpKeyValue,
  type NotificationWebhookType,
  type ProjectGitSettings,
  type ProjectPreview,
  type RoleEfforts,
  type RoleModels,
  type RunAutomation,
  type RunSubject,
  type SkillActivations,
  type SkillSource,
  type UserRole,
  type Workflow,
} from '@kanbrigade/shared'
import { sql } from 'drizzle-orm'
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'
import type { AutomationEvent } from '../automations/event.js'
import type { ExecutionData } from '../automations/execution.js'

const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`
const createdAt = () => text('created_at').notNull().default(now)

export const projects = sqliteTable(
  'projects',
  {
    id: text('id').primaryKey(),
    /**
     * Owner (`users.id`). No foreign key: adding one would rebuild the table, and the cascades
     * would empty the runs; a user's projects are deleted through `ProjectService`, files included.
     */
    userId: text('user_id').notNull().default(DEFAULT_USER_ID),
    name: text('name').notNull(),
    repoUrl: text('repo_url').notNull(),
    forge: text('forge', { enum: ['github', 'gitlab', 'other'] }).notNull(),
    defaultBranch: text('default_branch').notNull().default('main'),
    ticketStore: text('ticket_store', { enum: ['kanbrigade', 'repo'] })
      .notNull()
      .default('kanbrigade'),
    /** Columns of the board and the agent profile each one launches. */
    workflow: text('workflow', { mode: 'json' })
      .$type<Workflow>()
      .notNull()
      .default(DEFAULT_WORKFLOW),
    /** Harness of each agent profile, by profile id. */
    defaultAgents: text('default_agents', { mode: 'json' }).$type<DefaultAgents>().notNull(),
    /** Model of each agent profile, by profile id. */
    models: text('models', { mode: 'json' }).$type<RoleModels>().notNull().default({}),
    /** Reasoning effort of each agent profile, by profile id. */
    efforts: text('efforts', { mode: 'json' }).$type<RoleEfforts>().notNull().default({}),
    /** Tool versions of the project through mise. */
    mise: integer('mise', { mode: 'boolean' }).notNull().default(false),
    /** Git identity and conventions of the agents; empty field: the application setting. */
    git: text('git', { mode: 'json' })
      .$type<ProjectGitSettings>()
      .notNull()
      .default({ userName: '', userEmail: '', commitFormat: '', language: '' }),
    /** Role block of each profile's system prompt, by profile id; empty: the profile's own. */
    agentPrompts: text('agent_prompts', { mode: 'json' })
      .$type<AgentPrompts>()
      .notNull()
      .default({}),
    /** Roles that get each server of the MCP catalog, by server name. */
    mcpServers: text('mcp_servers', { mode: 'json' }).$type<McpActivations>().notNull().default({}),
    /** Roles that get each library skill, by skill name. */
    skills: text('skills', { mode: 'json' }).$type<SkillActivations>().notNull().default({}),
    /** Android SDK and JDK 17 for the agents. */
    android: integer('android', { mode: 'boolean' }).notNull().default(false),
    /** How the tickets' app runs for a preview in the server's browser. */
    // `files` came later (migration 0028): the column's default has none, read as empty.
    preview: text('preview', { mode: 'json' })
      .$type<Omit<ProjectPreview, 'files'> & Partial<Pick<ProjectPreview, 'files'>>>()
      .notNull()
      .default({ type: 'auto', root: '', install: '', command: '', port: 0 }),
    autoRun: integer('auto_run', { mode: 'boolean' }).notNull().default(true),
    /** Days in Done before a ticket is archived; 0: never. */
    archiveAfterDays: integer('archive_after_days').notNull().default(7),
    /** Main switch of the automations. */
    automationSettings: text('automation_settings', { mode: 'json' })
      .$type<AutomationSettings>()
      .notNull()
      .default(DEFAULT_AUTOMATION_SETTINGS),
    status: text('status', { enum: ['cloning', 'ready', 'error'] }).notNull(),
    error: text('error'),
    createdAt: createdAt(),
  },
  (t) => [index('projects_user_idx').on(t.userId)],
)

/** Agent runs. The `queued` rows form the queue: no Redis. */
export const agentRuns = sqliteTable(
  'agent_runs',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /**
     * 0 for a run without a ticket: making the column nullable would rebuild the table, and the
     * cascades would empty the events, questions and reviews. Read through `runSubject`.
     */
    ticketId: integer('ticket_id').notNull(),
    ticketTitle: text('ticket_title').notNull(),
    /** What a run without a ticket works on: a pull request, or the project. */
    target: text('target', { mode: 'json' }).$type<Exclude<RunSubject, { kind: 'ticket' }>>(),
    /** What the automation that launched the run expects of it. */
    automation: text('automation', { mode: 'json' }).$type<RunAutomation>(),
    /** Commit the agent started from: what follows is its work. */
    startSha: text('start_sha'),
    /** Last message of the agent in full; `result` holds its first line. */
    report: text('report'),
    agent: text('agent').$type<HarnessId>().notNull(),
    mode: text('mode', { enum: ['async', 'sync'] }).notNull(),
    /** Agent profile of the run (`spec`, `dev`, `review` or one of the library's). */
    role: text('role').notNull(),
    status: text('status', {
      enum: [
        'queued',
        'running',
        'waiting_input',
        'succeeded',
        'failed',
        'cancelled',
        'interrupted',
      ],
    }).notNull(),
    instructions: text('instructions'),
    /** Model requested at launch (empty: the harness's default; null: not recorded). */
    model: text('model'),
    /** Reasoning effort requested at launch (empty: the model's default; null: not recorded). */
    effort: text('effort'),
    result: text('result'),
    /** Agent session, to resume a run after a pause or a restart. */
    sessionId: text('session_id'),
    tmuxSession: text('tmux_session'),
    workdir: text('workdir'),
    /** Token that authenticates the agent with the platform MCP server. */
    mcpToken: text('mcp_token').notNull(),
    costUsd: real('cost_usd'),
    /** Tokens reported by the harness (ACP `usage`), summed over the turns of the run. */
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    cacheReadTokens: integer('cache_read_tokens'),
    cacheWriteTokens: integer('cache_write_tokens'),
    thoughtTokens: integer('thought_tokens'),
    createdAt: createdAt(),
    startedAt: text('started_at'),
    finishedAt: text('finished_at'),
  },
  (t) => [
    index('agent_runs_ticket_idx').on(t.projectId, t.ticketId),
    index('agent_runs_status_idx').on(t.status),
  ],
)

export const runEvents = sqliteTable(
  'run_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['text', 'tool', 'mcp', 'user', 'status', 'error'] }).notNull(),
    text: text('text').notNull(),
    tool: text('tool'),
    at: text('at').notNull().default(now),
  },
  (t) => [index('run_events_run_idx').on(t.runId)],
)

export const questions = sqliteTable(
  'questions',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id, { onDelete: 'cascade' }),
    question: text('question').notNull(),
    header: text('header'),
    options: text('options', { mode: 'json' })
      .$type<{ label: string; description?: string }[]>()
      .notNull(),
    multiSelect: integer('multi_select', { mode: 'boolean' }).notNull().default(false),
    answer: text('answer'),
    createdAt: createdAt(),
    answeredAt: text('answered_at'),
  },
  (t) => [index('questions_run_idx').on(t.runId)],
)

export const reviews = sqliteTable('reviews', {
  runId: text('run_id')
    .primaryKey()
    .references(() => agentRuns.id, { onDelete: 'cascade' }),
  summary: text('summary').notNull(),
  remarks: text('remarks', { mode: 'json' })
    .$type<{ level: 'bloquant' | 'suggestion' | 'question'; file?: string; text: string }[]>()
    .notNull(),
  createdAt: createdAt(),
})

/** Tracking of a ticket's PR/MR through the forge API (polled regularly). */
export const ticketForge = sqliteTable(
  'ticket_forge',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    ticketId: integer('ticket_id').notNull(),
    url: text('url').notNull(),
    number: integer('number').notNull(),
    state: text('state', { enum: ['open', 'merged', 'closed'] }).notNull(),
    draft: integer('draft', { mode: 'boolean' }).notNull().default(false),
    title: text('title'),
    headSha: text('head_sha'),
    ci: text('ci', { enum: ['none', 'pending', 'success', 'failure'] }).notNull(),
    checks: text('checks', { mode: 'json' })
      .$type<
        { name: string; state: 'pending' | 'success' | 'failure' | 'skipped'; url?: string }[]
      >()
      .notNull(),
    /** Random token of the APK download URL (QR code link). */
    apkToken: text('apk_token'),
    apk: text('apk', { mode: 'json' }).$type<{
      fileName: string
      size: number
      sha: string
      file: string
      readyAt: string
    }>(),
    /** Artifacts already opened without finding an APK, for the `headSha` commit. */
    scannedArtifacts: text('scanned_artifacts', { mode: 'json' }).$type<string[]>().notNull(),
    /** Commit for which the CI failure has already been reported. */
    ciFailedSha: text('ci_failed_sha'),
    error: text('error'),
    checkedAt: text('checked_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.ticketId] }),
    uniqueIndex('ticket_forge_apk_token_idx').on(t.apkToken),
  ],
)

/** Commits the agents made, whoever their git identity is. */
export const agentCommits = sqliteTable(
  'agent_commits',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    sha: text('sha').notNull(),
    /** What a rebase keeps of the commit: its author date and its subject. */
    signature: text('signature').notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.sha] })],
)

/** The automations of the projects. */
export const automations = sqliteTable(
  'automations',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** Read through `AutomationInput`, which gives the options added since their default. */
    rule: text('rule', { mode: 'json' }).$type<AutomationInput>().notNull(),
    /** Enabled, enabled again or its trigger changed: only what comes after counts. */
    armedAt: text('armed_at').notNull(),
    /** What existed when it was armed is recorded as seen. */
    primed: integer('primed', { mode: 'boolean' }).notNull().default(false),
    /** Last time its trigger was read. */
    readAt: text('read_at'),
    createdAt: createdAt(),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (t) => [index('automations_project_idx').on(t.projectId)],
)

/** Events each automation already handled, or that came before it (`AutomationEvent.key`). */
export const automationSeen = sqliteTable(
  'automation_seen',
  {
    automationId: text('automation_id')
      .notNull()
      .references(() => automations.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    at: text('at').notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.automationId, t.key] })],
)

/** Executions of the automations. They outlive their automation, whose rule they keep. */
export const automationExecutions = sqliteTable(
  'automation_executions',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    automationId: text('automation_id').notNull(),
    /** The automation as it was when the event came. */
    rule: text('rule', { mode: 'json' }).$type<AutomationInput>().notNull(),
    event: text('event', { mode: 'json' }).$type<AutomationEvent>().notNull(),
    /** `issue:44`, `pr:31`; null: the event has no target. */
    target: text('target'),
    state: text('state').$type<ExecutionState>().notNull(),
    manual: integer('manual', { mode: 'boolean' }).notNull().default(false),
    runId: text('run_id'),
    /** Steps, reason and results. */
    data: text('data', { mode: 'json' }).$type<ExecutionData>().notNull(),
    createdAt: createdAt(),
    updatedAt: text('updated_at').notNull().default(now),
    finishedAt: text('finished_at'),
  },
  (t) => [
    index('automation_executions_project_idx').on(t.projectId, t.state),
    index('automation_executions_automation_idx').on(t.automationId, t.createdAt),
    index('automation_executions_target_idx').on(t.projectId, t.target),
  ],
)

/** Events handled or set aside, and why: the latest lines of each project. */
export const automationJournal = sqliteTable(
  'automation_journal',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    automationId: text('automation_id').notNull(),
    automationName: text('automation_name').notNull(),
    /** Set once an execution handles the event. */
    executionId: text('execution_id'),
    /** Kept to launch by hand an event set aside. */
    event: text('event', { mode: 'json' }).$type<AutomationEvent>().notNull(),
    outcome: text('outcome').$type<JournalOutcome>().notNull(),
    reason: text('reason', { mode: 'json' }).$type<ErrorInfo>(),
    params: text('params', { mode: 'json' })
      .$type<Record<string, string | number>>()
      .notNull()
      .default({}),
    at: text('at').notNull().default(now),
  },
  (t) => [
    index('automation_journal_project_idx').on(t.projectId, t.id),
    index('automation_journal_automation_idx').on(t.automationId, t.at),
  ],
)

/** Latest APK built by the dev agent in each ticket's worktree (Android projects). */
export const devApks = sqliteTable(
  'dev_apks',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    ticketId: integer('ticket_id').notNull(),
    /** Random token of the download URL (QR code link). */
    token: text('token').notNull(),
    fileName: text('file_name').notNull(),
    size: integer('size').notNull(),
    /** Worktree commit at build time. */
    sha: text('sha').notNull(),
    /** Path in the APK folder. */
    file: text('file').notNull(),
    readyAt: text('ready_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.ticketId] }),
    uniqueIndex('dev_apks_token_idx').on(t.token),
  ],
)

/** Conversations with the chat agent of a project. */
export const conversations = sqliteTable(
  'conversations',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    agent: text('agent').$type<HarnessId>().notNull(),
    /** Model asked for (empty: the harness default). */
    model: text('model').notNull().default(''),
    /** Reasoning effort asked for (empty: the model's default). */
    effort: text('effort').notNull().default(''),
    status: text('status', { enum: ['idle', 'running', 'waiting_input'] })
      .notNull()
      .default('idle'),
    /** Other projects cited in the conversation: the agent reads their code and tickets. */
    linkedProjects: text('linked_projects', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default([]),
    /** Kept at the top of the history. */
    pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
    /** Session of the agent, resumed after its process stopped (idle, restart). */
    sessionId: text('session_id'),
    /** Token that authenticates the agent with the platform MCP server. */
    mcpToken: text('mcp_token').notNull(),
    costUsd: real('cost_usd'),
    createdAt: createdAt(),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (t) => [
    index('conversations_project_idx').on(t.projectId),
    uniqueIndex('conversations_mcp_token_idx').on(t.mcpToken),
  ],
)

/** Tokens of each turn of a chat agent, to file a long conversation's usage under the right day. */
export const conversationUsage = sqliteTable(
  'conversation_usage',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    agent: text('agent').$type<HarnessId>().notNull(),
    /** Model asked for (empty: the harness default). */
    model: text('model').notNull().default(''),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    cacheReadTokens: integer('cache_read_tokens'),
    cacheWriteTokens: integer('cache_write_tokens'),
    thoughtTokens: integer('thought_tokens'),
    at: text('at').notNull().default(now),
  },
  (t) => [
    index('conversation_usage_project_idx').on(t.projectId, t.at),
    index('conversation_usage_conversation_idx').on(t.conversationId),
  ],
)

export const conversationEvents = sqliteTable(
  'conversation_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    kind: text('kind', {
      enum: ['user', 'text', 'tool', 'mcp', 'status', 'error', 'ticket', 'settings', 'question'],
    }).notNull(),
    text: text('text').notNull(),
    tool: text('tool'),
    ticket: text('ticket', { mode: 'json' }).$type<ChatTicketAction>(),
    /** Stored with the MCP servers' secrets in clear, to undo; masked on the way out. */
    settings: text('settings', { mode: 'json' }).$type<ChatSettingsAction>(),
    question: text('question', { mode: 'json' }).$type<ChatQuestion>(),
    at: text('at').notNull().default(now),
  },
  (t) => [index('conversation_events_conversation_idx').on(t.conversationId)],
)

/**
 * Skills of each user's library: their files live in the user's skill folder
 * (`DATA_DIR/skills/<name>/` for the `default` user), and the frontmatter of `SKILL.md` holds
 * the name and the description. The row records where the skill comes from.
 */
export const skills = sqliteTable(
  'skills',
  {
    userId: text('user_id').notNull().default(DEFAULT_USER_ID),
    name: text('name').notNull(),
    source: text('source', { mode: 'json' }).$type<SkillSource>().notNull(),
    createdAt: createdAt(),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.userId, t.name] })],
)

/**
 * Users, created at their first SSO login and identified by the issuer and subject of their
 * ID token. The `default` row is the implicit user of the single-user mode.
 */
export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    issuer: text('issuer').notNull(),
    subject: text('subject').notNull(),
    login: text('login').notNull(),
    name: text('name').notNull(),
    email: text('email').notNull().default(''),
    /** From the SSO groups, refreshed at each login. */
    role: text('role').$type<UserRole>().notNull().default('user'),
    /** Disabled by an admin: refused at login, their agents do not start. */
    disabled: integer('disabled', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAt(),
    lastLoginAt: text('last_login_at'),
    /** Last authenticated request, written at most once every few minutes. */
    lastSeenAt: text('last_seen_at'),
  },
  (t) => [uniqueIndex('users_identity_idx').on(t.issuer, t.subject)],
)

/** Browser sessions; the cookie holds the token, the row only its SHA-256. */
export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** ID token of the login, the hint of the SSO's logout. */
    idToken: text('id_token'),
    expiresAt: text('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('sessions_user_idx').on(t.userId), index('sessions_expires_idx').on(t.expiresAt)],
)

/** Browsers that receive a user's notifications through Web Push, one row per subscription. */
export const pushSubscriptions = sqliteTable(
  'push_subscriptions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** URL of the browser's push service; a browser enabling again on another account moves it. */
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    label: text('label').notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('push_subscriptions_endpoint_idx').on(t.endpoint),
    index('push_subscriptions_user_idx').on(t.userId),
  ],
)

/** Services (Gotify, ntfy, Slack… or any other) that receive a user's notifications. */
export const notificationWebhooks = sqliteTable(
  'notification_webhooks',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').$type<NotificationWebhookType>().notNull(),
    name: text('name').notNull().default(''),
    url: text('url').notNull(),
    token: text('token').notNull().default(''),
    /** Telegram: chat the bot writes to. */
    chatId: text('chat_id').notNull().default(''),
    /** Custom webhooks: headers and JSON body of the request. */
    headers: text('headers', { mode: 'json' }).$type<McpKeyValue[]>().notNull().default([]),
    body: text('body').notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [index('notification_webhooks_user_idx').on(t.userId)],
)

/** Settings of the instance (`INSTANCE_SETTING_KEYS`). */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).notNull(),
})

/** Each user's own settings: every key but the instance's. */
export const userSettings = sqliteTable(
  'user_settings',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    value: text('value', { mode: 'json' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
)
