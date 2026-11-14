import { closeSync, openSync, readSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { GitSettings } from '@kanbrigade/shared'
import { gitConfigEnv } from '../forges/git-credentials.js'
import { packageManagerVariable, type PackageManager } from './package-manager.js'

/** Tools whose usual version files mise reads (`.nvmrc`, `.python-version`…). */
const IDIOMATIC_TOOLS = 'node,python,java,ruby,go'

/** Folder of the tool versions mise installs (`DATA_DIR/tools/mise`, see `applyMiseSettings`). */
export function miseDataDir(): string {
  const share = process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share')
  return process.env.MISE_DATA_DIR ?? join(share, 'mise')
}

/** Folder of mise's shims: each command there takes the tool version of the current folder. */
export function miseShimsDir(): string {
  return join(miseDataDir(), 'shims')
}

/**
 * Sets mise up through the server's environment, like git: tool versions in `dataDir`
 * (next to the binary, in `DATA_DIR/tools`), without prompting, with the usual version
 * files, and trusting the `mise.toml` of clones and worktrees (the agents run the
 * repository's code anyway). Settings already present take precedence.
 */
export function applyMiseSettings(dataDir: string, trustedDirs: string[]) {
  process.env.MISE_DATA_DIR ??= dataDir
  process.env.MISE_YES ??= '1'
  process.env.MISE_IDIOMATIC_VERSION_FILE_ENABLE_TOOLS ??= IDIOMATIC_TOOLS
  process.env.MISE_TRUSTED_CONFIG_PATHS = [process.env.MISE_TRUSTED_CONFIG_PATHS, ...trustedDirs]
    .filter(Boolean)
    .join(delimiter)
}

/**
 * Variables of the server's environment that the agents, their terminals and the previews
 * inherit: a list of what they need, so that a secret the server is given later does not reach
 * them by default. Provider keys and forge tokens are kept (the `default` user's: `Accounts.env`
 * empties them for the others); `AGENT_ENV` adds names, or prefixes ending with `*`.
 */
const INHERITED_NAMES = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'HOSTNAME',
  'LANG',
  'LANGUAGE',
  'TZ',
  'TERM',
  'COLORTERM',
  'TMPDIR',
  'SSH_AUTH_SOCK',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'NODE_EXTRA_CA_CERTS',
  'JAVA_HOME',
  'ANDROID_HOME',
  'ANDROID_SDK_ROOT',
  'GRADLE_USER_HOME',
  'GRADLE_OPTS',
]
const INHERITED_PREFIXES = [
  'LC_',
  'XDG_',
  'MISE_',
  'GIT_',
  // Providers and forges: keys, tokens and config folders of the harnesses and CLIs.
  'ANTHROPIC_',
  'CLAUDE_',
  'OPENAI_',
  'CODEX_',
  'OPENCODE_',
  'COPILOT_',
  'GH_',
  'GITHUB_',
  'GLAB_',
  'GITLAB_',
]

export function inheritedEnv(
  env: NodeJS.ProcessEnv = process.env,
  extra = process.env.AGENT_ENV ?? '',
): Record<string, string> {
  const added = extra
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
  const names = new Set([...INHERITED_NAMES, ...added.filter((name) => !name.endsWith('*'))])
  const prefixes = [
    ...INHERITED_PREFIXES,
    ...added.filter((name) => name.endsWith('*')).map((name) => name.slice(0, -1)),
  ]
  return Object.fromEntries(
    Object.entries(env).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined &&
        (names.has(entry[0]) || prefixes.some((prefix) => entry[0].startsWith(prefix))),
    ),
  )
}

/** Android SDK to give the agents: `ANDROID_HOME`, and the matching JDK. */
export interface AndroidSdk {
  home: string
  javaHome?: string
}

/** An idle Gradle daemon stops after 15 min (3 h by default): it holds 1 to 2 GB. */
const GRADLE_DAEMON_IDLE_MS = 15 * 60_000

/**
 * Environment of the agents, in async mode as in tmux: the server's PATH (with `gh`/`glab`
 * installed on demand) and the git and mise configuration, plus the tools the project
 * enables. `mise`: its shims go in front of the PATH. `android`: the Android SDK and its
 * JDK, behind mise's shims. `git`: the commit author, if set (otherwise the one from the
 * server's git configuration). `packageManager`: the version mise gives the
 * package manager's shim (see `misePackageManager`), with `mise` only.
 */
export function agentEnv({
  mise = false,
  android,
  git,
  packageManager,
}: {
  mise?: boolean
  android?: AndroidSdk
  git?: Pick<GitSettings, 'userName' | 'userEmail'>
  packageManager?: PackageManager
} = {}): Record<string, string> {
  const path = [
    ...(mise ? [miseShimsDir()] : []),
    ...(android
      ? [
          join(android.home, 'cmdline-tools', 'latest', 'bin'),
          join(android.home, 'platform-tools'),
          ...(android.javaHome ? [join(android.javaHome, 'bin')] : []),
        ]
      : []),
    process.env.PATH ?? '',
  ]
  return {
    PATH: path.join(delimiter),
    ...gitConfigEnv(),
    ...gitIdentityEnv(git),
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] =>
          entry[0].startsWith('MISE_') && entry[1] !== undefined,
      ),
    ),
    ...(mise &&
      packageManager && { [packageManagerVariable(packageManager)]: packageManager.version }),
    ...(android && {
      ANDROID_HOME: android.home,
      ANDROID_SDK_ROOT: android.home,
      ...(android.javaHome && { JAVA_HOME: android.javaHome }),
      GRADLE_OPTS: [
        `-Dorg.gradle.daemon.idletimeout=${GRADLE_DAEMON_IDLE_MS}`,
        process.env.GRADLE_OPTS,
      ]
        .filter(Boolean)
        .join(' '),
    }),
  }
}

/** The author and committer override `user.name` and `user.email` of any configuration. */
function gitIdentityEnv(git?: Pick<GitSettings, 'userName' | 'userEmail'>): Record<string, string> {
  return {
    ...(git?.userName && { GIT_AUTHOR_NAME: git.userName, GIT_COMMITTER_NAME: git.userName }),
    ...(git?.userEmail && { GIT_AUTHOR_EMAIL: git.userEmail, GIT_COMMITTER_EMAIL: git.userEmail }),
  }
}

/**
 * A harness written in JavaScript (`#!/usr/bin/env node`) runs with the server's node:
 * in the agents' PATH, `node` is the project's one, possibly too old for the harness.
 */
export function withServerNode([command, ...args]: [string, ...string[]]): [string, ...string[]] {
  return isNodeScript(command) ? [process.execPath, command, ...args] : [command, ...args]
}

function isNodeScript(file: string): boolean {
  let fd: number | undefined
  try {
    fd = openSync(file, 'r')
    const head = Buffer.alloc(128)
    const length = readSync(fd, head, 0, head.length, 0)
    const shebang = head.subarray(0, length).toString('utf8').split('\n')[0] ?? ''
    return /^#!.*\bnode\b/.test(shebang)
  } catch {
    // Command looked up in the PATH, or unreadable file: run as is.
    return false
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}
