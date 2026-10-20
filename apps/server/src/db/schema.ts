import { sql } from 'drizzle-orm'
import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'

const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`
const createdAt = () => text('created_at').notNull().default(now)

export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  repoUrl: text('repo_url').notNull(),
  forge: text('forge', { enum: ['github', 'gitlab', 'other'] }).notNull(),
  defaultBranch: text('default_branch').notNull().default('main'),
  ticketStore: text('ticket_store', { enum: ['kanbrigade', 'repo'] })
    .notNull()
    .default('kanbrigade'),
  defaultAgents: text('default_agents', { mode: 'json' })
    .$type<{ spec: 'claude' | 'codex'; dev: 'claude' | 'codex'; review: 'claude' | 'codex' }>()
    .notNull(),
  autoRun: integer('auto_run', { mode: 'boolean' }).notNull().default(true),
  status: text('status', { enum: ['cloning', 'ready', 'error'] }).notNull(),
  error: text('error'),
  createdAt: createdAt(),
})

/** Exécutions d'agents. Les lignes `queued` forment la file : pas de Redis. */
export const agentRuns = sqliteTable(
  'agent_runs',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    ticketId: integer('ticket_id').notNull(),
    ticketTitle: text('ticket_title').notNull(),
    agent: text('agent', { enum: ['claude', 'codex'] }).notNull(),
    mode: text('mode', { enum: ['async', 'sync'] }).notNull(),
    role: text('role', { enum: ['spec', 'dev', 'review'] }).notNull(),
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
    result: text('result'),
    /** Session de l'agent, pour reprendre une exécution après une pause ou un redémarrage. */
    sessionId: text('session_id'),
    tmuxSession: text('tmux_session'),
    workdir: text('workdir'),
    /** Jeton qui authentifie l'agent auprès du serveur MCP de la plateforme. */
    mcpToken: text('mcp_token').notNull(),
    costUsd: real('cost_usd'),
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

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).notNull(),
})
