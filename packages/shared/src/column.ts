import { z } from 'zod'

export const ColumnId = z.enum(['backlog', 'spec', 'ready', 'dev', 'review', 'done'])
export type ColumnId = z.infer<typeof ColumnId>

export const AgentRole = z.enum(['spec', 'dev', 'review'])
export type AgentRole = z.infer<typeof AgentRole>

export const Column = z.object({
  id: ColumnId,
  title: z.string(),
  /** Agent lancé quand un ticket entre dans la colonne. */
  role: AgentRole.optional(),
})
export type Column = z.infer<typeof Column>

export const DEFAULT_COLUMNS: readonly Column[] = [
  { id: 'backlog', title: 'Backlog' },
  { id: 'spec', title: 'Spec', role: 'spec' },
  { id: 'ready', title: 'Prêt' },
  { id: 'dev', title: 'Dev', role: 'dev' },
  { id: 'review', title: 'Review', role: 'review' },
  { id: 'done', title: 'Fait' },
]

export function columnRole(id: ColumnId): AgentRole | undefined {
  return DEFAULT_COLUMNS.find((c) => c.id === id)?.role
}

export const ROLE_LABELS: Record<AgentRole, string> = {
  spec: 'Spec',
  dev: 'Dev',
  review: 'Review',
}
