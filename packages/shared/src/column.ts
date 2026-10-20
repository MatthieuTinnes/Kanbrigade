import { z } from 'zod'

export const ColumnId = z.enum(['backlog', 'spec', 'todo', 'in_progress', 'review', 'done'])
export type ColumnId = z.infer<typeof ColumnId>

export const Column = z.object({
  id: ColumnId,
  title: z.string(),
})
export type Column = z.infer<typeof Column>

export const DEFAULT_COLUMNS: readonly Column[] = [
  { id: 'backlog', title: 'Backlog' },
  { id: 'spec', title: 'Spec' },
  { id: 'todo', title: 'À faire' },
  { id: 'in_progress', title: 'En cours' },
  { id: 'review', title: 'Review' },
  { id: 'done', title: 'Terminé' },
]
