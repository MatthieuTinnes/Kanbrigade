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

/** Runs a command without a shell and returns its standard output. */
export function exec(
  command: string,
  args: string[],
  options: {
    cwd?: string
    env?: NodeJS.ProcessEnv
    timeoutMs?: number
    signal?: AbortSignal
    /** Exit codes accepted besides 0 (`git diff --no-index` exits with 1). */
    okCodes?: number[]
  } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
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
  })
}

/** Like `exec`, but returns `undefined` instead of failing. */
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
