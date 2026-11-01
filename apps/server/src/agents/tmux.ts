import { exec, tryExec } from '../lib/exec.js'
import { agentEnv, withServerNode } from './agent-env.js'

/**
 * tmux sessions of the sync mode: the agent's CLI runs in tmux, so the tab can be
 * closed and reattached later, even after a server restart.
 */
export class TmuxSessions {
  static sessionName(projectId: string, ticketId: number): string {
    return `kb-${projectId}-${ticketId}`.replace(/[^a-zA-Z0-9_-]/g, '-')
  }

  async start(options: {
    name: string
    cwd: string
    command: [string, ...string[]]
    env?: Record<string, string>
  }): Promise<void> {
    // The agents' environment, even if tmux was already running with another one.
    const env = Object.entries({ ...agentEnv(), ...options.env }).flatMap(([k, v]) => [
      '-e',
      `${k}=${v}`,
    ])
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
      ...env,
      '--',
      ...withServerNode(options.command),
    ])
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

  async kill(name: string): Promise<void> {
    await tryExec('tmux', ['kill-session', '-t', `=${name}`])
  }
}
