import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { exec, tryExec } from '../lib/exec.js'
import { PROCESS_TAG, processesTagged, stopProcesses } from '../lib/processes.js'
import { agentEnv, inheritedEnv, withServerNode } from './agent-env.js'

/**
 * Shell of a session (`env -i sh -c LAUNCHER kanbrigade-session <dir> <command…>`): starts from
 * an empty environment (not the tmux server's, which is the Kanbrigade server's), exports the
 * variables of `<dir>/env`, deletes that file, runs the command and removes `<dir>` once it ends,
 * the session being killed included (the hangup reaches the command, then the trap runs).
 */
const LAUNCHER = [
  'dir=$1; shift',
  'trap \'rm -rf -- "$dir"\' EXIT',
  "trap 'exit 129' HUP",
  "trap 'exit 143' TERM",
  'set -a; . "$dir/env"; set +a',
  'rm -f -- "$dir/env"',
  '"$@"',
].join('\n')

/** Variables as `NAME='value'` lines for `sh`; a name the shell cannot take is left out. */
export function shellEnv(env: Record<string, string>): string {
  return Object.entries(env)
    .filter(([name]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
    .map(([name, value]) => `${name}='${value.replaceAll("'", "'\\''")}'\n`)
    .join('')
}

/**
 * tmux sessions of the sync mode: the agent's CLI runs in tmux, so the tab can be
 * closed and reattached later, even after a server restart.
 */
export class TmuxSessions {
  static sessionName(projectId: string, ticketId: number): string {
    return `kb-${projectId}-${ticketId}`.replace(/[^a-zA-Z0-9_-]/g, '-')
  }

  /**
   * A private folder (0700) for the files of a session that hold secrets: `start` removes it
   * when the session's command ends, or right away if the session does not start.
   */
  static async privateDir(): Promise<string> {
    return mkdtemp(join(tmpdir(), 'kanbrigade-session-'))
  }

  /**
   * Opens the session. Neither the environment nor `files` go through a command line: they would
   * show in `ps` for the whole session, and in the error of a session that fails to start. The
   * environment is written to a file of `dir` (0600) that a shell reads then deletes before
   * running the command; `files` (absolute paths in `dir`, 0600) stay until the command ends.
   */
  async start(options: {
    name: string
    cwd: string
    command: [string, ...string[]]
    env?: Record<string, string>
    /** From `privateDir()`; one of its own otherwise. */
    dir?: string
    files?: Record<string, string>
  }): Promise<void> {
    const dir = options.dir ?? (await TmuxSessions.privateDir())
    try {
      for (const [path, content] of Object.entries(options.files ?? {})) {
        if (dirname(path) !== dir) throw new Error(`Session file out of its folder: ${path}`)
        await writeFile(path, content, { mode: 0o600 })
      }
      // The agents' environment, whatever the tmux server's.
      const envFile = join(dir, 'env')
      const env = {
        ...inheritedEnv(),
        ...agentEnv(),
        ...options.env,
        [PROCESS_TAG]: TmuxSessions.tag(options.name),
      }
      await writeFile(envFile, shellEnv(env), { mode: 0o600 })
      await exec('tmux', [
        'new-session',
        '-d',
        '-s',
        options.name,
        '-x',
        '120',
        '-y',
        '34',
        '-c',
        options.cwd,
        '--',
        'env',
        '-i',
        '/bin/sh',
        '-c',
        LAUNCHER,
        'kanbrigade-session',
        dir,
        ...withServerNode(options.command),
      ])
    } catch (error) {
      await rm(dir, { recursive: true, force: true })
      throw error
    }
  }

  async has(name: string): Promise<boolean> {
    return (await tryExec('tmux', ['has-session', '-t', `=${name}`])) !== undefined
  }

  /** Visible content and recent history of the pane, as plain text. */
  async capture(name: string, lines = 2000): Promise<string> {
    return exec('tmux', ['capture-pane', '-p', '-J', '-S', `-${lines}`, '-t', `=${name}:`])
  }

  /** Types a text into the session then submits it with Enter. */
  async send(name: string, text: string): Promise<void> {
    await exec('tmux', ['send-keys', '-t', `=${name}:`, '-l', text])
    await exec('tmux', ['send-keys', '-t', `=${name}:`, 'Enter'])
  }

  /**
   * Closes the session, then stops what its command started and left behind (a dev server in the
   * background), the session being already over included.
   */
  async kill(name: string): Promise<void> {
    await tryExec('tmux', ['kill-session', '-t', `=${name}`])
    await stopProcesses(() => processesTagged(TmuxSessions.tag(name)))
  }

  /** `PROCESS_TAG` of the session's processes. */
  private static tag(name: string): string {
    return `tmux-${name}`
  }
}
