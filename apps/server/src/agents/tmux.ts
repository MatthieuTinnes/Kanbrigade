import { gitConfigEnv } from '../forges/git-credentials.js'
import { exec, tryExec } from '../lib/exec.js'

/**
 * Sessions tmux du mode synchrone : le CLI de l'agent tourne dans tmux, si bien
 * qu'on peut fermer l'onglet et se rattacher plus tard, même après un redémarrage du serveur.
 */
export class TmuxSessions {
  static sessionName(projectId: string, ticketId: number): string {
    return `kb-${projectId}-${ticketId}`.replace(/[^a-zA-Z0-9_-]/g, '-')
  }

  async start(options: {
    name: string
    cwd: string
    command: string[]
    env?: Record<string, string>
  }): Promise<void> {
    // Le PATH du serveur (avec `gh`/`glab` installés à la demande) et ses aides aux identifiants
    // git, même si tmux tournait déjà.
    const env = Object.entries({
      PATH: process.env.PATH ?? '',
      ...gitConfigEnv(),
      ...options.env,
    }).flatMap(([k, v]) => ['-e', `${k}=${v}`])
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
      ...options.command,
    ])
  }

  async has(name: string): Promise<boolean> {
    return (await tryExec('tmux', ['has-session', '-t', `=${name}`])) !== undefined
  }

  /** Contenu visible et historique récent du panneau, en texte brut. */
  async capture(name: string, lines = 2000): Promise<string> {
    return exec('tmux', ['capture-pane', '-p', '-J', '-S', `-${lines}`, '-t', `=${name}:`])
  }

  /** Tape un texte dans la session puis valide avec Entrée. */
  async send(name: string, text: string): Promise<void> {
    await exec('tmux', ['send-keys', '-t', `=${name}:`, '-l', text])
    await exec('tmux', ['send-keys', '-t', `=${name}:`, 'Enter'])
  }

  async kill(name: string): Promise<void> {
    await tryExec('tmux', ['kill-session', '-t', `=${name}`])
  }
}
