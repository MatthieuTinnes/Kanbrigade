import { execFile } from 'node:child_process'

export class CommandError extends Error {
  constructor(
    readonly command: string,
    readonly stderr: string,
    readonly exitCode: number | null,
  ) {
    super(`${command} : ${stderr.trim() || `code ${exitCode}`}`)
  }
}

/** Lance une commande sans shell et renvoie sa sortie standard. */
export function exec(
  command: string,
  args: string[],
  options: {
    cwd?: string
    env?: NodeJS.ProcessEnv
    timeoutMs?: number
    signal?: AbortSignal
    /** Écrit sur l'entrée standard de la commande. */
    input?: string
    /** Codes de sortie acceptés en plus de 0 (`git diff --no-index` sort en 1). */
    okCodes?: number[]
  } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      command,
      args,
      {
        cwd: options.cwd,
        env: options.env ?? process.env,
        timeout: options.timeoutMs ?? 120_000,
        signal: options.signal,
        maxBuffer: 32 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        const code = error && typeof error.code === 'number' ? error.code : null
        if (error && !(code !== null && options.okCodes?.includes(code))) {
          reject(new CommandError([command, ...args].join(' '), stderr || error.message, code))
        } else {
          resolve(stdout)
        }
      },
    )
    if (options.input !== undefined) {
      // La commande peut quitter sans tout lire : EPIPE n'est pas une erreur.
      child.stdin?.on('error', () => undefined)
      child.stdin?.end(options.input)
    }
  })
}

/** Comme `exec`, mais renvoie `undefined` au lieu d'échouer. */
export async function tryExec(
  command: string,
  args: string[],
  options?: Parameters<typeof exec>[2],
): Promise<string | undefined> {
  try {
    return await exec(command, args, options)
  } catch {
    return undefined
  }
}
