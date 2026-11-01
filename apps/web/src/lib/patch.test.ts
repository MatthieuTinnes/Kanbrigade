import { describe, expect, it } from 'vitest'
import { diffTotals, parsePatch, splitRows } from './patch'

const PATCH = `diff --git a/src/app.ts b/src/app.ts
index 1111111..2222222 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,4 +1,4 @@ export function main() {
 const a = 1
-const b = 2
+const b = 3

 const c = 4
@@ -10,2 +10,3 @@
 end()
+more()
\\ No newline at end of file
diff --git a/notes.md b/notes.md
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/notes.md
@@ -0,0 +1,2 @@
+# Notes
+--- not a header
diff --git a/old.txt b/old.txt
deleted file mode 100644
index 4444444..0000000
--- a/old.txt
+++ /dev/null
@@ -1 +0,0 @@
-bye
diff --git a/a b.txt b/c d.txt
similarity index 90%
rename from a b.txt
rename to c d.txt
diff --git a/logo.png b/logo.png
new file mode 100644
index 0000000..5555555
Binary files /dev/null and b/logo.png differ
`

describe('parsePatch', () => {
  const files = parsePatch(PATCH)

  it('splits the patch by file, with status and counts', () => {
    expect(
      files.map(({ path, oldPath, status, binary, additions, deletions }) => ({
        path,
        oldPath,
        status,
        binary,
        additions,
        deletions,
      })),
    ).toEqual([
      {
        path: 'src/app.ts',
        oldPath: undefined,
        status: 'modified',
        binary: false,
        additions: 2,
        deletions: 1,
      },
      {
        path: 'notes.md',
        oldPath: undefined,
        status: 'added',
        binary: false,
        additions: 2,
        deletions: 0,
      },
      {
        path: 'old.txt',
        oldPath: undefined,
        status: 'deleted',
        binary: false,
        additions: 0,
        deletions: 1,
      },
      {
        path: 'c d.txt',
        oldPath: 'a b.txt',
        status: 'renamed',
        binary: false,
        additions: 0,
        deletions: 0,
      },
      {
        path: 'logo.png',
        oldPath: undefined,
        status: 'added',
        binary: true,
        additions: 0,
        deletions: 0,
      },
    ])
  })

  it('numbers the old and new lines of each hunk', () => {
    expect(files[0]!.lines).toEqual([
      { kind: 'hunk', text: '@@ -1,4 +1,4 @@ export function main() {' },
      { kind: 'context', text: 'const a = 1', oldLine: 1, newLine: 1 },
      { kind: 'removed', text: 'const b = 2', oldLine: 2 },
      { kind: 'added', text: 'const b = 3', newLine: 2 },
      { kind: 'context', text: '', oldLine: 3, newLine: 3 },
      { kind: 'context', text: 'const c = 4', oldLine: 4, newLine: 4 },
      { kind: 'hunk', text: '@@ -10,2 +10,3 @@' },
      { kind: 'context', text: 'end()', oldLine: 10, newLine: 10 },
      { kind: 'added', text: 'more()', newLine: 11 },
      { kind: 'note', text: '\\ No newline at end of file' },
    ])
    expect(files[1]!.lines.at(-1)).toEqual({
      kind: 'added',
      text: '--- not a header',
      newLine: 2,
    })
  })

  it('keeps the truncation notice of a cut patch', () => {
    const cut = parsePatch('diff --git a/x b/x\n@@ -1 +1 @@\n-a\n… (diff tronqué)')
    expect(cut[0]!.lines.at(-1)).toEqual({ kind: 'note', text: '… (diff tronqué)' })
  })

  it('returns no file for an empty patch', () => {
    expect(parsePatch('')).toEqual([])
  })
})

describe('diffTotals', () => {
  it('sums additions and deletions', () => {
    expect(
      diffTotals([
        { additions: 3, deletions: 1 },
        { additions: 0, deletions: 4 },
      ]),
    ).toEqual({ additions: 3, deletions: 5 })
    expect(diffTotals([])).toEqual({ additions: 0, deletions: 0 })
  })
})

describe('splitRows', () => {
  it('pairs removals with the additions that follow them', () => {
    const [file] = parsePatch('diff --git a/x b/x\n@@ -1,4 +1,3 @@\n a\n-b\n-c\n+B\n d\n+e\n-f\n')
    const rows = splitRows(file!.lines).map((row) =>
      row.kind === 'full' ? row.line.text : [row.left?.text ?? null, row.right?.text ?? null],
    )
    expect(rows).toEqual([
      '@@ -1,4 +1,3 @@',
      ['a', 'a'],
      ['b', 'B'],
      ['c', null],
      ['d', 'd'],
      [null, 'e'],
      ['f', null],
    ])
  })
})
