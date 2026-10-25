import { closeSync, openSync, readSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { GitSettings } from '@kanbrigade/shared'
import { gitConfigEnv } from '../forges/git-credentials.js'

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

/**
 * Environnement des agents, en mode asynchrone comme dans tmux : le PATH du serveur (avec
 * `gh`/`glab` installés à la demande) et la configuration de git et de mise. `mise` : le projet
 * utilise mise, dont les shims passent alors devant le PATH. `git` : l'auteur des commits,
 * s'il est réglé (sinon celui de la configuration git du serveur).
 */
export function agentEnv({
  mise = false,
  git,
}: { mise?: boolean; git?: Pick<GitSettings, 'userName' | 'userEmail'> } = {}): Record<
  string,
  string
> {
  const path = process.env.PATH ?? ''
  return {
    PATH: mise ? [miseShimsDir(), path].join(delimiter) : path,
    ...gitConfigEnv(),
    ...gitIdentityEnv(git),
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] =>
          entry[0].startsWith('MISE_') && entry[1] !== undefined,
      ),
    ),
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
