import { z } from 'zod'
import type { Locale } from './locale.js'

/** Identifier of a column or of an agent profile: written in the tickets' files and in the runs. */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/

/** Column of a project's board, chosen in its workflow. */
export const ColumnId = z.string().regex(SLUG_PATTERN, 'Identifiant de colonne invalide')
export type ColumnId = z.infer<typeof ColumnId>

/** Who an MCP server or a skill is given to besides the agent profiles: the chat agent. */
export const CHAT_ROLE = 'chat'

/** Agent profile a run plays (`spec`, `dev`, `review`, or one of the library's). */
export const AgentRole = z
  .string()
  .regex(SLUG_PATTERN, 'Identifiant de profil invalide')
  .refine((id) => id !== CHAT_ROLE, 'Identifiant réservé à l’agent de discussion')
export type AgentRole = z.infer<typeof AgentRole>

export const Column = z.object({
  id: ColumnId,
  /** Empty: the translated title of a known column id (`columnTitle`), else the id. */
  title: z.string().trim().max(40),
  /** Agent profile launched when a ticket enters the column. */
  agent: AgentRole.optional(),
  /** The agent starts by itself when a ticket enters the column (projects with `autoRun`). */
  autoStart: z.boolean(),
  /** Column the ticket moves to once the column's agent succeeds; absent: it stays. */
  onSuccess: ColumnId.optional(),
  /** Column the ticket is sent back to when the agent's review has blocking remarks. */
  onBlocking: ColumnId.optional(),
  /** The chat agent may create tickets in the column and move them there. */
  chat: z.boolean(),
})
export type Column = z.infer<typeof Column>

/** The board of a project: its columns in order, where tickets arrive and where they end. */
export const Workflow = z
  .object({
    columns: z.array(Column).min(2).max(20),
    /** New tickets arrive there. */
    entry: ColumnId,
    /** A merged PR moves the ticket there; Done tickets get archived after the project's delay. */
    done: ColumnId,
  })
  .superRefine((workflow, ctx) => {
    const ids = new Set<string>()
    workflow.columns.forEach((column, index) => {
      if (ids.has(column.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['columns', index, 'id'],
          message: `Colonne « ${column.id} » en double`,
        })
      }
      ids.add(column.id)
    })
    const exists = (id: string | undefined, path: (string | number)[]) => {
      if (id !== undefined && !ids.has(id)) {
        ctx.addIssue({ code: 'custom', path, message: `Colonne « ${id} » inconnue` })
      }
    }
    exists(workflow.entry, ['entry'])
    exists(workflow.done, ['done'])
    if (workflow.entry === workflow.done) {
      ctx.addIssue({
        code: 'custom',
        path: ['done'],
        message: 'La colonne de fin doit être différente de celle d’entrée',
      })
    }
    workflow.columns.forEach((column, index) => {
      exists(column.onSuccess, ['columns', index, 'onSuccess'])
      exists(column.onBlocking, ['columns', index, 'onBlocking'])
      if (column.id === workflow.done && column.agent) {
        ctx.addIssue({
          code: 'custom',
          path: ['columns', index, 'agent'],
          message: 'La colonne de fin n’a pas d’agent',
        })
      }
      if (column.chat && column.agent && column.autoStart) {
        ctx.addIssue({
          code: 'custom',
          path: ['columns', index, 'chat'],
          message: 'L’agent de discussion ne dépose pas de ticket là où un agent démarre seul',
        })
      }
    })
  })
export type Workflow = z.infer<typeof Workflow>

/** Titles of the column ids Kanbrigade proposes, when a column has none of its own. */
export const DEFAULT_COLUMN_TITLES: Record<Locale, Record<string, string>> = {
  fr: {
    backlog: 'Backlog',
    spec: 'Spec',
    ready: 'Prêt',
    dev: 'Dev',
    review: 'Review',
    done: 'Fait',
    security: 'Audit sécurité',
    docs: 'Docs',
    'in-progress': 'En cours',
    'to-review': 'À relire',
  },
  en: {
    backlog: 'Backlog',
    spec: 'Spec',
    ready: 'Ready',
    dev: 'Dev',
    review: 'Review',
    done: 'Done',
    security: 'Security audit',
    docs: 'Docs',
    'in-progress': 'In progress',
    'to-review': 'To review',
  },
}

/** Kanbrigade's board: spec, then dev, then review. */
export const DEFAULT_WORKFLOW: Workflow = {
  columns: [
    { id: 'backlog', title: '', autoStart: false, chat: true },
    { id: 'spec', title: '', agent: 'spec', autoStart: true, chat: false },
    { id: 'ready', title: '', autoStart: false, chat: true },
    { id: 'dev', title: '', agent: 'dev', autoStart: true, onSuccess: 'review', chat: false },
    { id: 'review', title: '', agent: 'review', autoStart: true, onBlocking: 'dev', chat: false },
    { id: 'done', title: '', autoStart: false, chat: false },
  ],
  entry: 'backlog',
  done: 'done',
}

/** Title of a column: its own, else the one of its id in the locale, else the id. */
export function columnTitle(column: Pick<Column, 'id' | 'title'>, locale: Locale): string {
  return column.title.trim() || DEFAULT_COLUMN_TITLES[locale][column.id] || column.id
}

export function findColumn(workflow: Workflow, id: string): Column | undefined {
  return workflow.columns.find((c) => c.id === id)
}

/** Agent profile of a column; `undefined` for a column without agent or an unknown column. */
export function columnAgent(workflow: Workflow, id: string): AgentRole | undefined {
  return findColumn(workflow, id)?.agent
}

/** The column after this one in the board's order; none after the last one. */
export function nextColumn(workflow: Workflow, id: string): Column | undefined {
  const index = workflow.columns.findIndex((c) => c.id === id)
  return index < 0 ? undefined : workflow.columns[index + 1]
}

/** Column a ticket shows in: its own, or the entry when its column left the workflow. */
export function boardColumn(workflow: Workflow, status: string): ColumnId {
  return findColumn(workflow, status) ? status : workflow.entry
}

/** Columns the chat agent may put tickets in. */
export function chatColumns(workflow: Workflow): Column[] {
  return workflow.columns.filter((c) => c.chat)
}

/** Agent profiles the workflow launches, in the board's order, each once. */
export function workflowRoles(workflow: Workflow): AgentRole[] {
  return [...new Set(workflow.columns.flatMap((c) => (c.agent ? [c.agent] : [])))]
}
