import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { PROCESS_TAG, processesIn, processesTagged, stopProcesses } from './processes.js'

const root = mkdtempSync(join(tmpdir(), 'kanbrigade-processes-'))
const children: ChildProcess[] = []

afterAll(() => {
  for (const child of children) child.kill('SIGKILL')
  rmSync(root, { recursive: true, force: true })
})

/** A shell that waits in `cwd` (it and its `sleep`); `trap` makes it ignore SIGTERM. */
function start(cwd: string, options: { tag?: string; ignoreTerm?: boolean } = {}): number {
  const script = `${options.ignoreTerm ? 'trap "" TERM; ' : ''}while :; do sleep 0.1; done`
  const child = spawn('sh', ['-c', script], {
    cwd,
    env: { ...process.env, ...(options.tag && { [PROCESS_TAG]: options.tag }) },
    stdio: 'ignore',
  })
  children.push(child)
  return child.pid!
}

describe.skipIf(process.platform !== 'linux')('processes', () => {
  it('finds the processes running under a folder, even once it is deleted', async () => {
    const dir = mkdtempSync(join(root, 'cwd-'))
    mkdirSync(join(dir, 'apps/web'), { recursive: true })
    const inside = start(join(dir, 'apps/web'))
    const outside = start(root)
    const neighbour = start(mkdtempSync(join(root, 'cwd-')))

    expect(await processesIn(dir)).toContain(inside)
    rmSync(dir, { recursive: true, force: true })
    const found = await processesIn(dir)
    expect(found).toContain(inside)
    expect(found).not.toContain(outside)
    expect(found).not.toContain(neighbour)
  })

  it('finds the processes by their tag', async () => {
    const tagged = start(root, { tag: 'run-1' })
    const other = start(root, { tag: 'run-2' })
    const untagged = start(root)

    const found = await processesTagged('run-1')
    expect(found).toContain(tagged)
    expect(found).not.toContain(other)
    expect(found).not.toContain(untagged)
  })

  it('stops them, with SIGKILL for those that ignore SIGTERM', async () => {
    const dir = mkdtempSync(join(root, 'cwd-'))
    start(dir)
    start(dir, { ignoreTerm: true })

    await stopProcesses(() => processesIn(dir), 300)

    expect(await processesIn(dir)).toEqual([])
  })
})
