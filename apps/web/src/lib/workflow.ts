import {
  automationProfile,
  slugify,
  SLUG_PATTERN,
  type AgentRole,
  type Automation,
  type Column,
  type ColumnId,
  type ProjectSummary,
  type RepoAccess,
  type Workflow,
} from '@kanbrigade/shared'
import { profileOf } from './labels'

/** Color of each access level, the same on the board, in the editors and in the templates. */
export const ACCESS_COLORS: Record<RepoAccess, string> = {
  read: 'var(--status-ready)',
  execute: 'var(--warn)',
  write: 'var(--accent)',
}

/** Access of a profile of the library. */
export function roleAccess(role: AgentRole): RepoAccess | undefined {
  return profileOf(role)?.access
}

export interface ProfileUses {
  columns: { project: string; column: Column }[]
  automations: { project: string; automation: Automation }[]
}

/**
 * What launches a profile in the projects: the columns of their workflow, and their automations,
 * switched off or not (the server keeps the profile of both). `rules`: automations by project.
 */
export function profileUses(
  role: AgentRole,
  projects: readonly Pick<ProjectSummary, 'id' | 'name' | 'workflow'>[],
  rules: Readonly<Record<string, readonly Automation[]>>,
): ProfileUses {
  return {
    columns: projects.flatMap(({ name, workflow }) =>
      workflow.columns
        .filter((column) => column.agent === role)
        .map((column) => ({ project: name, column })),
    ),
    automations: projects.flatMap(({ id, name }) =>
      (rules[id] ?? [])
        .filter((automation) => automationProfile(automation) === role)
        .map((automation) => ({ project: name, automation })),
    ),
  }
}

/** Free column id from a title: `qa`, `qa-2`… */
export function newColumnId(workflow: Workflow, title: string): ColumnId {
  const base = slugify(title).slice(0, 36) || 'column'
  const taken = new Set(workflow.columns.map((c) => c.id))
  let id = SLUG_PATTERN.test(base) ? base : 'column'
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
  return id
}

/**
 * Where the tickets of each removed column end up, following the chain when a target was
 * removed too; columns of `next` only.
 */
export function resolveMoves(
  moves: Record<ColumnId, ColumnId>,
  next: Workflow,
): Record<ColumnId, ColumnId> {
  const kept = new Set(next.columns.map((c) => c.id))
  const resolved: Record<ColumnId, ColumnId> = {}
  for (const from of Object.keys(moves)) {
    if (kept.has(from)) continue
    let to = moves[from]
    const seen = new Set([from])
    while (to && !kept.has(to) && !seen.has(to)) {
      seen.add(to)
      to = moves[to]
    }
    resolved[from] = to && kept.has(to) ? to : next.entry
  }
  return resolved
}
