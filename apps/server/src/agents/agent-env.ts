import { closeSync, openSync, readSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { GitSettings } from '@kanbrigade/shared'
import { gitConfigEnv } from '../forges/git-credentials.js'
import { packageManagerVariable, type PackageManager } from './package-manager.js'

/** Outils dont mise lit les fichiers de version habituels (`.nvmrc`, `.python-version`…). */
const IDIOMATIC_TOOLS = 'node,python,java,ruby,go'

/** Dossier des shims de mise : chaque commande y prend la version d'outil du dossier courant. */
export function miseShimsDir(): string {
  const share = process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share')
  return join(process.env.MISE_DATA_DIR ?? join(share, 'mise'), 'shims')
}

/**
 * Règle mise par l'environnement du serveur, comme git : versions d'outils dans `dataDir`
 * (à côté du binaire, dans `DATA_DIR/tools`), sans question, avec les fichiers de version
 * habituels, et en faisant confiance aux `mise.toml` des clones et des worktrees (les agents
 * exécutent de toute façon le code du dépôt). Les réglages déjà présents passent avant.
 */
export function applyMiseSettings(dataDir: string, trustedDirs: string[]) {
  process.env.MISE_DATA_DIR ??= dataDir
  process.env.MISE_YES ??= '1'
  process.env.MISE_IDIOMATIC_VERSION_FILE_ENABLE_TOOLS ??= IDIOMATIC_TOOLS
  process.env.MISE_TRUSTED_CONFIG_PATHS = [process.env.MISE_TRUSTED_CONFIG_PATHS, ...trustedDirs]
    .filter(Boolean)
    .join(delimiter)
}

/** SDK Android à donner aux agents : `ANDROID_HOME`, et le JDK qui va avec. */
export interface AndroidSdk {
  home: string
  javaHome?: string
}

/** Un démon Gradle inactif s'arrête au bout de 15 min (3 h par défaut) : il garde 1 à 2 Go. */
const GRADLE_DAEMON_IDLE_MS = 15 * 60_000

/**
 * Environnement des agents, en mode asynchrone comme dans tmux : le PATH du serveur (avec
 * `gh`/`glab` installés à la demande) et la configuration de git et de mise, plus les outils
 * qu'active le projet. `mise` : ses shims passent devant le PATH. `android` : le SDK Android et
 * son JDK, derrière les shims de mise. `git` : l'auteur des commits, s'il est réglé (sinon
 * celui de la configuration git du serveur). `packageManager`: the version mise gives the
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

/** L'auteur et le committer passent avant `user.name` et `user.email` de toute configuration. */
function gitIdentityEnv(git?: Pick<GitSettings, 'userName' | 'userEmail'>): Record<string, string> {
  return {
    ...(git?.userName && { GIT_AUTHOR_NAME: git.userName, GIT_COMMITTER_NAME: git.userName }),
    ...(git?.userEmail && { GIT_AUTHOR_EMAIL: git.userEmail, GIT_COMMITTER_EMAIL: git.userEmail }),
  }
}

/**
 * Un harnais écrit en JavaScript (`#!/usr/bin/env node`) tourne avec le node du serveur :
 * dans le PATH des agents, `node` est celui du projet, peut-être trop ancien pour le harnais.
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
    // Commande cherchée dans le PATH, ou fichier illisible : lancée telle quelle.
    return false
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}
