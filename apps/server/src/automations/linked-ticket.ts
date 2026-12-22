import { prNumber, type AutomationTarget, type Ticket } from '@kanbrigade/shared'

/**
 * Ticket of the board an issue or a pull request belongs to: the latest one created from the
 * issue; the one that has the pull request, or its branch before the pull request is recorded.
 */
export function linkedTicket(
  tickets: readonly Ticket[],
  target: AutomationTarget,
  branch?: string,
): Ticket | undefined {
  if (target.kind === 'issue') {
    return tickets
      .filter((t) => t.source?.kind === 'issue' && t.source.number === target.number)
      .sort((a, b) => b.id - a.id)[0]
  }
  return (
    tickets.find((t) => prNumber(t.prUrl) === target.number) ??
    (branch ? tickets.find((t) => !t.prUrl && t.branch === branch) : undefined)
  )
}
