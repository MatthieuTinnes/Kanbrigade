import { existsSync } from 'node:fs'
import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { ticketBranch, type Project, type Ticket } from '@kanbrigade/shared'
import { branchExists, clone, git, parseNumstat, type DiffFile } from '../lib/git.js'

/** Checkout of the chat agent, next to the ticket worktrees (dot: not counted as one of them). */
const CHAT_CHECKOUT = '.chat'

/** State of the chat agent's checkout after a sync. */
export interface ChatCheckout {
  dir: string
  /** Branch read, `origin/<branch>` when the remote has it. */
  base: string
  commit: string
  /** Why the fetch failed: the checkout stays at the last commit fetched. */
  fetchError?: string
}

/** Clones des dépôts et worktrees Git, un par ticket. */
export class Workspaces {
  constructor(
    private readonly reposDir: string,
    private readonly worktreesDir: string,
  ) {}

  repoDir(projectId: string): string {
    return join(this.reposDir, projectId)
  }

  worktreeDir(projectId: string, ticket: Pick<Ticket, 'id' | 'slug'>): string {
    return join(this.worktreesDir, projectId, `ticket-${ticket.id}-${ticket.slug}`)
  }

  chatDir(projectId: string): string {
    return join(this.worktreesDir, projectId, CHAT_CHECKOUT)
  }

  /** Clone la branche principale du projet, sinon celle du dépôt ; renvoie la branche extraite. */
  async clone(project: Pick<Project, 'id' | 'repoUrl' | 'defaultBranch'>): Promise<string> {
    await mkdir(this.reposDir, { recursive: true })
    return clone(project.repoUrl, this.repoDir(project.id), project.defaultBranch || undefined)
  }

  /** Efface le clone et les worktrees du projet. */
  async remove(projectId: string): Promise<void> {
    await Promise.all([
      rm(join(this.worktreesDir, projectId), { recursive: true, force: true }),
      rm(this.repoDir(projectId), { recursive: true, force: true }),
    ])
  }

  async worktreeCount(projectId: string): Promise<number> {
    const dir = join(this.worktreesDir, projectId)
    return existsSync(dir) ? (await readdir(dir)).filter((e) => !e.startsWith('.')).length : 0
  }

  /**
   * Crée (ou réutilise) le worktree du ticket, sur la branche `ticket/<id>-<slug>`
   * partie de la branche principale à jour.
   */
  async ensureWorktree(
    project: Pick<Project, 'id' | 'defaultBranch'>,
    ticket: Pick<Ticket, 'id' | 'slug' | 'branch'>,
  ): Promise<{ dir: string; branch: string }> {
    const repo = this.repoDir(project.id)
    const branch = ticket.branch ?? ticketBranch(ticket)
    const dir = this.worktreeDir(project.id, ticket)
    if (existsSync(dir)) return { dir, branch }

    await mkdir(join(this.worktreesDir, project.id), { recursive: true })
    await git(repo, ['fetch', '--quiet', 'origin'], 5 * 60_000).catch(() => undefined)
    if (await branchExists(repo, `refs/heads/${branch}`)) {
      await git(repo, ['worktree', 'add', dir, branch])
    } else {
      const base = (await branchExists(repo, `refs/remotes/origin/${project.defaultBranch}`))
        ? `origin/${project.defaultBranch}`
        : project.defaultBranch
      await git(repo, ['worktree', 'add', '-b', branch, dir, base])
    }
    return { dir, branch }
  }

  /**
   * Brings the chat agent's checkout to the remote's main branch: fetch, then a detached worktree
   * at `origin/<branch>`. The clone itself is left alone: its checked-out branch is never updated,
   * and with the `repo` ticket store it holds the tickets (`.kanban/`).
   */
  async syncChatCheckout(project: Pick<Project, 'id' | 'defaultBranch'>): Promise<ChatCheckout> {
    const repo = this.repoDir(project.id)
    const dir = this.chatDir(project.id)
    let fetchError: string | undefined
    try {
      await git(repo, ['fetch', '--quiet', 'origin'], 2 * 60_000)
    } catch (error) {
      fetchError = (error as Error).message.trim().split('\n').slice(-3).join('\n')
    }
    const base = (await branchExists(repo, `refs/remotes/origin/${project.defaultBranch}`))
      ? `origin/${project.defaultBranch}`
      : project.defaultBranch
    if (existsSync(dir)) {
      await git(dir, ['checkout', '--quiet', '--force', '--detach', base])
      await git(dir, ['clean', '-fdq'])
    } else {
      await mkdir(join(this.worktreesDir, project.id), { recursive: true })
      // A checkout deleted by hand stays registered until pruned.
      await git(repo, ['worktree', 'prune'])
      await git(repo, ['worktree', 'add', '--quiet', '--detach', dir, base])
    }
    const commit = (await git(dir, ['rev-parse', 'HEAD'])).trim()
    return { dir, base, commit, fetchError }
  }

  /** Différences entre la branche principale et le worktree (ou la branche) du ticket. */
  async diff(
    project: Pick<Project, 'id' | 'defaultBranch'>,
    ticket: Pick<Ticket, 'id' | 'slug' | 'branch'>,
  ): Promise<{ files: DiffFile[]; patch: string; base: string } | undefined> {
    const repo = this.repoDir(project.id)
    const worktree = this.worktreeDir(project.id, ticket)
    const base = (await branchExists(repo, `refs/remotes/origin/${project.defaultBranch}`))
      ? `origin/${project.defaultBranch}`
      : project.defaultBranch

    let cwd: string
    let range: string[]
    if (existsSync(worktree)) {
      // Depuis le worktree : inclut les modifications non commitées.
      cwd = worktree
      range = [(await git(worktree, ['merge-base', base, 'HEAD'])).trim()]
    } else if (ticket.branch && (await branchExists(repo, `refs/heads/${ticket.branch}`))) {
      cwd = repo
      range = [`${base}...${ticket.branch}`]
    } else {
      return undefined
    }

    let [numstat, patch] = await Promise.all([
      git(cwd, ['diff', '--numstat', ...range]),
      git(cwd, ['diff', ...range]),
    ])
    if (cwd === worktree) {
      // Les fichiers créés mais pas encore ajoutés n'apparaissent pas dans `git diff`.
      const untracked = (await git(cwd, ['ls-files', '--others', '--exclude-standard']))
        .split('\n')
        .filter(Boolean)
      for (const file of untracked) {
        const args = ['diff', '--no-index', '--', '/dev/null', file]
        numstat += (
          await git(cwd, ['diff', '--numstat', ...args.slice(1)], undefined, [1])
        ).replace('/dev/null => ', '')
        patch += await git(cwd, args, undefined, [1])
      }
    }
    const MAX_PATCH = 400_000
    return {
      base,
      files: parseNumstat(numstat),
      patch: patch.length > MAX_PATCH ? `${patch.slice(0, MAX_PATCH)}\n… (diff tronqué)` : patch,
    }
  }

  async status(dir: string): Promise<number> {
    if (!existsSync(dir)) return 0
    return (await git(dir, ['status', '--porcelain'])).split('\n').filter(Boolean).length
  }
}
