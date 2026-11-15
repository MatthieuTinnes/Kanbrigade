import { readdir, readFile, readlink } from 'node:fs/promises'
import { sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

/**
 * Variable that marks the processes started for an agent: its children inherit it, even those that
 * leave its process group (`setsid`, a background server) or outlive it, reparented to init.
 */
export const PROCESS_TAG = 'KANBRIGADE_PROCESS'

/** Every process but the server, from `/proc` (Linux only: none elsewhere). */
async function pids(): Promise<number[]> {
  const entries = await readdir('/proc').catch(() => [])
  return entries
    .filter((name) => /^\d+$/.test(name))
    .map(Number)
    .filter((pid) => pid !== process.pid)
}

/** Processes whose working directory is `dir` or under it, the folder deleted since included. */
export async function processesIn(dir: string): Promise<number[]> {
  const found: number[] = []
  for (const pid of await pids()) {
    const cwd = (await readlink(`/proc/${pid}/cwd`).catch(() => undefined))?.replace(
      / \(deleted\)$/,
      '',
    )
    if (cwd && (cwd === dir || cwd.startsWith(dir + sep))) found.push(pid)
  }
  return found
}

/** Processes started with `PROCESS_TAG=<tag>` in their environment. */
export async function processesTagged(tag: string): Promise<number[]> {
  const entry = `${PROCESS_TAG}=${tag}`
  const found: number[] = []
  for (const pid of await pids()) {
    const environ = await readFile(`/proc/${pid}/environ`, 'utf8').catch(() => '')
    if (environ.split('\0').includes(entry)) found.push(pid)
  }
  return found
}

/** Still running: a zombie (left for a parent to reap) is not. */
async function alive(pid: number): Promise<boolean> {
  const stat = await readFile(`/proc/${pid}/stat`, 'utf8').catch(() => undefined)
  if (stat === undefined) return false
  const state = stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3)
  return state !== 'Z' && state !== 'X'
}

function signal(pid: number, name: NodeJS.Signals) {
  try {
    process.kill(pid, name)
  } catch {
    // Already gone.
  }
}

/** Waits until none of `pids` runs anymore, `ms` at most; returns those still running. */
async function waitFor(pids: number[], ms: number): Promise<number[]> {
  const until = Date.now() + ms
  let left = pids
  for (;;) {
    left = (await Promise.all(left.map(async (pid) => ((await alive(pid)) ? [pid] : [])))).flat()
    if (!left.length || Date.now() >= until) return left
    await sleep(100)
  }
}

/** SIGTERM, then SIGKILL to what is left after `graceMs`; resolves once they are all gone. */
async function terminate(pids: number[], graceMs: number): Promise<void> {
  for (const pid of pids) signal(pid, 'SIGTERM')
  const left = await waitFor(pids, graceMs)
  for (const pid of left) signal(pid, 'SIGKILL')
  await waitFor(left, 2_000)
}

/**
 * Stops the processes `find` lists, and again those it lists afterwards: a shell stopping may have
 * started one more child meanwhile.
 */
export async function stopProcesses(find: () => Promise<number[]>, graceMs = 5_000): Promise<void> {
  for (let round = 0; round < 5; round++) {
    const pids = await find()
    if (!pids.length) return
    await terminate(pids, graceMs)
  }
}
