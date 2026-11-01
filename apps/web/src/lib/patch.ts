export interface PatchLine {
  /** `hunk`: `@@ … @@` header; `note`: `\ No newline at end of file` and other git remarks. */
  kind: 'context' | 'added' | 'removed' | 'hunk' | 'note'
  text: string
  oldLine?: number
  newLine?: number
}

export type PatchFileStatus = 'added' | 'deleted' | 'renamed' | 'modified'

export interface PatchFile {
  path: string
  /** Path before a rename. */
  oldPath?: string
  status: PatchFileStatus
  binary: boolean
  additions: number
  deletions: number
  lines: PatchLine[]
}

/** One row of the side by side view: old version on the left, new one on the right. */
export type SplitRow =
  { kind: 'full'; line: PatchLine } | { kind: 'pair'; left?: PatchLine; right?: PatchLine }

/** Sum of the lines added and removed across the files of a diff. */
export function diffTotals(files: readonly { additions: number; deletions: number }[]): {
  additions: number
  deletions: number
} {
  return files.reduce(
    (total, file) => ({
      additions: total.additions + file.additions,
      deletions: total.deletions + file.deletions,
    }),
    { additions: 0, deletions: 0 },
  )
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

/** Strips git's quoting and the `a/` or `b/` prefix of a path in a file header. */
function headerPath(raw: string): string | undefined {
  let path = raw.replace(/\t.*$/, '')
  if (path.startsWith('"') && path.endsWith('"')) path = path.slice(1, -1)
  if (path === '/dev/null') return undefined
  return path.replace(/^[ab]\//, '')
}

/** Path from `diff --git a/x b/x` (old and new path are the same unless renamed). */
function gitLinePath(line: string): string {
  const rest = line.slice('diff --git '.length)
  const half = (rest.length - 1) / 2
  if (Number.isInteger(half) && rest[half] === ' ') {
    const b = rest.slice(half + 1)
    if (headerPath(rest.slice(0, half)) === headerPath(b)) return headerPath(b) ?? b
  }
  const match = / b\/(.*)$/.exec(rest)
  return match ? match[1]! : rest
}

/** Splits a unified git patch into files, with old and new line numbers. */
export function parsePatch(patch: string): PatchFile[] {
  const files: PatchFile[] = []
  let file: PatchFile | undefined
  let inHunk = false
  let oldLine = 0
  let newLine = 0

  const raw = patch.split('\n')
  if (raw.at(-1) === '') raw.pop()
  for (const line of raw) {
    if (line.startsWith('diff --git ')) {
      file = {
        path: gitLinePath(line),
        status: 'modified',
        binary: false,
        additions: 0,
        deletions: 0,
        lines: [],
      }
      files.push(file)
      inHunk = false
      continue
    }
    if (!file) continue
    const hunk = HUNK.exec(line)
    if (hunk) {
      inHunk = true
      oldLine = Number(hunk[1])
      newLine = Number(hunk[2])
      file.lines.push({ kind: 'hunk', text: line })
      continue
    }
    if (!inHunk) {
      if (line.startsWith('new file mode')) file.status = 'added'
      else if (line.startsWith('deleted file mode')) file.status = 'deleted'
      else if (line.startsWith('rename from ')) {
        file.status = 'renamed'
        file.oldPath = line.slice('rename from '.length)
      } else if (line.startsWith('rename to ')) file.path = line.slice('rename to '.length)
      else if (line.startsWith('Binary files ') || line === 'GIT binary patch') file.binary = true
      else if (line.startsWith('+++ ')) file.path = headerPath(line.slice(4)) ?? file.path
      else if (line.startsWith('--- ') && file.status === 'deleted') {
        file.path = headerPath(line.slice(4)) ?? file.path
      }
      continue
    }
    const sign = line[0]
    const text = line.slice(1)
    if (sign === '+') {
      file.lines.push({ kind: 'added', text, newLine: newLine++ })
      file.additions++
    } else if (sign === '-') {
      file.lines.push({ kind: 'removed', text, oldLine: oldLine++ })
      file.deletions++
    } else if (sign === ' ' || line === '') {
      file.lines.push({ kind: 'context', text, oldLine: oldLine++, newLine: newLine++ })
    } else {
      file.lines.push({ kind: 'note', text: line })
    }
  }
  return files
}

/** Lays the lines of a file out side by side: removals facing the additions that replace them. */
export function splitRows(lines: readonly PatchLine[]): SplitRow[] {
  const rows: SplitRow[] = []
  let removed: PatchLine[] = []
  let added: PatchLine[] = []
  const flush = () => {
    for (let i = 0; i < Math.max(removed.length, added.length); i++) {
      rows.push({ kind: 'pair', left: removed[i], right: added[i] })
    }
    removed = []
    added = []
  }
  for (const line of lines) {
    if (line.kind === 'removed') {
      // A removal after additions starts a new block of changes.
      if (added.length) flush()
      removed.push(line)
    } else if (line.kind === 'added') {
      added.push(line)
    } else {
      flush()
      rows.push(
        line.kind === 'context'
          ? { kind: 'pair', left: line, right: line }
          : { kind: 'full', line },
      )
    }
  }
  flush()
  return rows
}
