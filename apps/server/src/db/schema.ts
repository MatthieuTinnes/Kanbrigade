import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

const createdAt = () =>
  text('created_at')
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`)

export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  repoUrl: text('repo_url').notNull(),
  defaultBranch: text('default_branch').notNull().default('main'),
  createdAt: createdAt(),
})

export const agentRuns = sqliteTable(
  'agent_runs',
  {
    id: text('id').primaryKey(),
    ticketId: integer('ticket_id').notNull(),
    agent: text('agent', { enum: ['claude', 'codex'] }).notNull(),
    mode: text('mode', { enum: ['async', 'sync'] }).notNull(),
    role: text('role', { enum: ['spec', 'dev', 'review'] }).notNull(),
    status: text('status', {
      enum: ['queued', 'running', 'waiting_input', 'succeeded', 'failed', 'cancelled'],
    }).notNull(),
    /** Session de l'agent, pour reprendre une exécution mise en pause (`defer`). */
    sessionId: text('session_id'),
    startedAt: text('started_at'),
    finishedAt: text('finished_at'),
    createdAt: createdAt(),
  },
  (t) => [index('agent_runs_ticket_idx').on(t.ticketId)],
)

/** File de jobs persistante : pas de Redis, reprise après redémarrage. */
export const jobs = sqliteTable(
  'jobs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    type: text('type').notNull(),
    payload: text('payload', { mode: 'json' }).notNull(),
    status: text('status', { enum: ['pending', 'running', 'done', 'failed'] })
      .notNull()
      .default('pending'),
    attempts: integer('attempts').notNull().default(0),
    runAt: text('run_at').notNull(),
    lockedAt: text('locked_at'),
    lastError: text('last_error'),
    createdAt: createdAt(),
  },
  (t) => [index('jobs_status_run_at_idx').on(t.status, t.runAt)],
)

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).notNull(),
})

/** Index des tickets : la source de vérité reste le fichier markdown. */
export const ticketIndex = sqliteTable('ticket_index', {
  id: integer('id').primaryKey(),
  projectId: text('project_id'),
  title: text('title').notNull(),
  status: text('status').notNull(),
  position: integer('position').notNull(),
  path: text('path').notNull(),
  updatedAt: text('updated_at').notNull(),
})
