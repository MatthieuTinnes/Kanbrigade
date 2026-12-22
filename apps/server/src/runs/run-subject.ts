import type { AgentRun, RepoAccess, RunSubject } from '@kanbrigade/shared'
import type { agentRuns } from '../db/schema.js'

type RunRow = typeof agentRuns.$inferSelect

/**
 * Subject of a stored run. With `ticketId` of the API, the only reader of `ticket_id`, which is 0
 * for a run without a ticket.
 */
export const runSubject = (row: Pick<RunRow, 'target' | 'ticketId'>): RunSubject =>
  row.target ?? { kind: 'ticket', ticketId: row.ticketId }

/**
 * What a run may do to the repository: its profile's access, capped by what its automation expects.
 * The agent of an external event only reads, and a report or a review never writes.
 */
export function runAccess(
  access: RepoAccess,
  { automation }: Pick<AgentRun, 'automation'>,
): RepoAccess {
  if (!automation) return access
  if (automation.readOnly) return 'read'
  const writes = automation.output === 'newPr' || automation.output === 'push'
  return access === 'write' && !writes ? 'execute' : access
}
