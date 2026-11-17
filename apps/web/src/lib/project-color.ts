/** Colors of the chart series (`--series-1` to `--series-7` in tokens.css). */
const HUES = 7

/**
 * Color of each project, one of the chart series, by order of creation: the first projects all
 * get a different color, and a project keeps its own while none older is deleted.
 */
export function projectHues(projects: { id: string; createdAt: string }[]): Map<string, number> {
  const sorted = [...projects].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  )
  return new Map(sorted.map((p, i) => [p.id, (i % HUES) + 1]))
}

/** Inline style that gives an element, and its children, the project's color as `--project`. */
export function projectStyle(hue: number | undefined): Record<string, string> {
  return { '--project': hue ? `var(--series-${hue})` : 'var(--subtle)' }
}
