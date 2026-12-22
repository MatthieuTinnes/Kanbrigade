import { existsSync } from 'node:fs'
import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { isGitArgument, ticketBranch, type Project, type Ticket } from '@kanbrigade/shared'
import { commitSignature, type CommitInfo } from '../forges/forge-client.js'
import { CommandError, tryExec } from '../lib/exec.js'
import { branchExists, clone, git, parseNumstat, type DiffFile } from '../lib/git.js'
import { KeyedQueue } from '../lib/keyed-queue.js'
import { processesIn, stopProcesses } from '../lib/processes.js'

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

/** Folder of a ticket's worktree, as found on disk. */
export interface TicketWorktree {
  dir: string
  ticketId: number
  slug: string
}

/** Git's message when another git process holds the lock file of what it writes. */
const LOCKED = /could not lock|cannot lock|Unable to create '[^']*\.lock'/i

/**
 * Runs `task` again once if git failed on a lock file: a git process this server does not
 * serialize (an agent's `git push -u` writing the config shared by the clone and its worktrees…)
 * held it. `task` must check the state again: a `worktree add -b` may have created its branch
 * before failing on the config.
 */
async function retryOnLock<T>(task: () => Promise<T>): Promise<T> {
  try {
    return await task()
  } catch (error) {
    if (!(error instanceof CommandError) || !LOCKED.test(error.stderr)) throw error
    await sleep(200 + Math.random() * 300)
    return task()
  }
}

/**
 * Repository clones and git worktrees, one per ticket. The git commands that write a clone
 * (fetch, worktree add/remove/prune, branch and config changes) run one at a time per project:
 * concurrent ones fail on the clone's lock files (`.git/config.lock`, refs). Projects stay
 * parallel.
 */
export class Workspaces {
  /** Git commands that write a project's clone, one at a time (key: project id). */
  readonly #queue = new KeyedQueue()

  constructor(
    private readonly reposDir: string,
    private readonly worktreesDir: string,
    /** Variables of the project owner's accounts, for the clones and fetches (`Accounts.env`). */
    private readonly envOf: (projectId: string) => Record<string, string> = () => ({}),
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

  /** Clones the project's main branch, else the repository's; returns the checked-out branch. */
  async clone(project: Pick<Project, 'id' | 'repoUrl' | 'defaultBranch'>): Promise<string> {
    await mkdir(this.reposDir, { recursive: true })
    return this.#queue.run(project.id, () =>
      clone(
        project.repoUrl,
        this.repoDir(project.id),
        project.defaultBranch || undefined,
        this.envOf(project.id),
      ),
    )
  }

  /** Erases the project's clone and worktrees, once what still runs in them is stopped. */
  async remove(projectId: string): Promise<void> {
    const dirs = [join(this.worktreesDir, projectId), this.repoDir(projectId)]
    await stopProcesses(async () => (await Promise.all(dirs.map(processesIn))).flat())
    await this.#queue.run(projectId, () =>
      Promise.all([
        rm(join(this.worktreesDir, projectId), { recursive: true, force: true }),
        rm(this.repoDir(projectId), { recursive: true, force: true }),
      ]),
    )
  }

  async worktreeCount(projectId: string): Promise<number> {
    const dir = join(this.worktreesDir, projectId)
    return existsSync(dir) ? (await readdir(dir)).filter((e) => !e.startsWith('.')).length : 0
  }

  /** The ticket worktrees of the project (`ticket-<id>-<slug>` folders). */
  async ticketWorktrees(projectId: string): Promise<TicketWorktree[]> {
    const dir = join(this.worktreesDir, projectId)
    if (!existsSync(dir)) return []
    return (await readdir(dir)).flatMap((name) => {
      const match = /^ticket-(\d+)-(.*)$/.exec(name)
      return match ? [{ dir: join(dir, name), ticketId: Number(match[1]), slug: match[2]! }] : []
    })
  }

  /**
   * Removes a ticket's worktree, once the processes still running in it are stopped (a dev server
   * left by an agent would write its caches there again). Without `force`, a worktree with
   * uncommitted changes is kept (returns false); its commits stay on the local branch, which is
   * only deleted with `deleteBranch`. A folder git no longer knows (no `.git`: what a process
   * wrote there after a removal) has nothing to keep and goes in any case.
   */
  async removeWorktree(
    projectId: string,
    dir: string,
    options: { force?: boolean; deleteBranch?: boolean } = {},
  ): Promise<boolean> {
    if (!existsSync(dir)) return true
    const repo = this.repoDir(projectId)
    const broken = !existsSync(join(dir, '.git'))
    if (!broken && !options.force && (await this.status(dir)) > 0) return false
    await stopProcesses(() => processesIn(dir))
    const branch = broken
      ? undefined
      : (await tryExec('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd: dir }))?.trim()
    // Broken worktree (`.git` file missing…): the folder goes, git forgets it.
    const erase = async () => {
      await rm(dir, { recursive: true, force: true })
      await retryOnLock(() => git(repo, ['worktree', 'prune']))
    }
    await this.#queue.run(projectId, async () => {
      if (broken) await erase()
      else await retryOnLock(() => git(repo, ['worktree', 'remove', '--force', dir])).catch(erase)
      if (options.deleteBranch && branch) {
        await retryOnLock(() => git(repo, ['branch', '--quiet', '-D', branch])).catch(
          () => undefined,
        )
      }
    })
    return true
  }

  /**
   * Creates (or reuses) the ticket's worktree, on the branch `ticket/<id>-<slug>`
   * started from the up-to-date main branch. A ticket whose local branch is gone (worktree
   * cleaned up then branch deleted) starts again from the remote branch when it exists.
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
    await this.#queue.run(project.id, async () => {
      // Created meanwhile by a call queued before this one (run and preview of the same ticket).
      if (existsSync(dir)) return
      await git(
        repo,
        ['fetch', '--quiet', 'origin'],
        5 * 60_000,
        undefined,
        this.envOf(project.id),
      ).catch(() => undefined)
      await retryOnLock(async () => {
        if (await branchExists(repo, `refs/heads/${branch}`)) {
          await git(repo, ['worktree', 'add', dir, branch])
        } else if (ticket.branch && (await branchExists(repo, `refs/remotes/origin/${branch}`))) {
          await git(repo, ['worktree', 'add', '-b', branch, dir, `origin/${branch}`])
        } else {
          const base = (await branchExists(repo, `refs/remotes/origin/${project.defaultBranch}`))
            ? `origin/${project.defaultBranch}`
            : project.defaultBranch
          await git(repo, ['worktree', 'add', '-b', branch, dir, base])
        }
      })
    })
    return { dir, branch }
  }

  /**
   * Worktree of a pull request (`pr-<n>`), at the latest commit of its head on the forge. Its
   * local branch has its own name: a ticket's worktree may have the head's checked out. `keep`:
   * an agent resumes there, its work stays as it is.
   */
  async ensurePrWorktree(
    project: Pick<Project, 'id'>,
    pr: { number: number; branch: string },
    keep = false,
  ): Promise<{ dir: string; branch: string }> {
    if (!isGitArgument(pr.branch)) throw new Error(`invalid branch name: ${pr.branch}`)
    const repo = this.repoDir(project.id)
    const dir = join(this.worktreesDir, project.id, `pr-${pr.number}`)
    if (keep && existsSync(dir)) return { dir, branch: pr.branch }
    const remote = `refs/remotes/origin/${pr.branch}`
    await mkdir(join(this.worktreesDir, project.id), { recursive: true })
    const local = `kanbrigade/pr-${pr.number}`
    await this.#queue.run(project.id, async () => {
      await this.#fetch(project.id, repo)
      if (existsSync(dir)) {
        // Left by a run that failed.
        const args = ['checkout', '--quiet', '--force', '--no-track', '-B', local, remote]
        await retryOnLock(() => git(dir, args))
        await git(dir, ['clean', '-fdq'])
      } else {
        await retryOnLock(() => git(repo, ['worktree', 'prune']))
        await retryOnLock(() =>
          git(repo, ['worktree', 'add', '--quiet', '--no-track', '-B', local, dir, remote]),
        )
      }
    })
    return { dir, branch: pr.branch }
  }

  /**
   * Worktree of a run without ticket nor pull request (`auto-<run>`), at the main branch: on a
   * new `branch`, or detached when the agent only reads. A resumed run finds its own again.
   */
  async ensureRunWorktree(
    project: Pick<Project, 'id' | 'defaultBranch'>,
    runId: string,
    branch?: string,
  ): Promise<{ dir: string }> {
    const repo = this.repoDir(project.id)
    const dir = join(this.worktreesDir, project.id, `auto-${runId}`)
    if (existsSync(dir)) return { dir }
    await mkdir(join(this.worktreesDir, project.id), { recursive: true })
    await this.#queue.run(project.id, async () => {
      await this.#fetch(project.id, repo)
      const base = `origin/${project.defaultBranch}`
      await retryOnLock(() =>
        git(repo, [
          ...['worktree', 'add', '--quiet'],
          ...(branch ? ['--no-track', '-B', branch] : ['--detach']),
          ...[dir, base],
        ]),
      )
    })
    return { dir }
  }

  /** The worktrees of the runs without a ticket worktree: `pr-<n>` and `auto-<run>` folders. */
  async automationWorktrees(projectId: string): Promise<{ dir: string; changedAt: number }[]> {
    const parent = join(this.worktreesDir, projectId)
    if (!existsSync(parent)) return []
    const names = (await readdir(parent)).filter((name) => /^(pr-\d+|auto-.+)$/.test(name))
    return Promise.all(
      names.map(async (name) => {
        const dir = join(parent, name)
        return { dir, changedAt: (await stat(dir)).mtimeMs }
      }),
    )
  }

  /**
   * Brings a clean worktree to the latest commit of its branch on the forge, when others pushed
   * there. Local commits or changes: it stays as it is, for its agent to sort out.
   */
  async fastForward(projectId: string, dir: string, branch: string): Promise<void> {
    if (!existsSync(dir) || !isGitArgument(branch)) return
    await this.#queue.run(projectId, () => this.#fetch(projectId, dir))
    if ((await this.status(dir)) > 0) return
    await tryExec('git', ['merge', '--quiet', '--ff-only', `origin/${branch}`], { cwd: dir })
  }

  /** Commit checked out in a worktree. */
  async head(dir: string): Promise<string> {
    return (await git(dir, ['rev-parse', 'HEAD'])).trim()
  }

  /** Branch checked out in a worktree; undefined: detached. */
  async branch(dir: string): Promise<string | undefined> {
    return (
      await tryExec('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd: dir })
    )?.trim()
  }

  /** Commits made in a worktree since `start`, without those merged from the branch `base`. */
  async commitsSince(dir: string, start: string, base: string): Promise<CommitInfo[]> {
    const exclude = (await branchExists(dir, `refs/remotes/origin/${base}`))
      ? [`^origin/${base}`]
      : []
    const format = '--format=%H%x09%aI%x09%s'
    const out = await git(dir, ['log', format, 'HEAD', `^${start}`, ...exclude, '--'])
    return out
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [sha, authoredAt, ...subject] = line.split('\t')
        return { sha: sha!, signature: commitSignature(authoredAt!, subject.join('\t')) }
      })
  }

  /** The remote branch has every commit of the worktree. */
  async isPushed(projectId: string, dir: string, branch: string): Promise<boolean> {
    await this.#queue.run(projectId, () => this.#fetch(projectId, dir))
    const remote = `refs/remotes/origin/${branch}`
    if (!(await branchExists(dir, remote))) return false
    return (await git(dir, ['rev-list', '--count', 'HEAD', `^${remote}`, '--'])).trim() === '0'
  }

  /** Reads the remote's branches, with the accounts of the project's owner. */
  #fetch(projectId: string, dir: string) {
    const args = ['fetch', '--quiet', 'origin']
    return git(dir, args, 5 * 60_000, undefined, this.envOf(projectId))
  }

  /**
   * Brings the chat agent's checkout to the remote's main branch: fetch, then a detached worktree
   * at `origin/<branch>`. The clone itself is left alone: its checked-out branch is never updated,
   * and with the `repo` ticket store it holds the tickets (`.kanban/`).
   */
  syncChatCheckout(project: Pick<Project, 'id' | 'defaultBranch'>): Promise<ChatCheckout> {
    return this.#queue.run(project.id, () => this.#syncChatCheckout(project))
  }

  async #syncChatCheckout(project: Pick<Project, 'id' | 'defaultBranch'>): Promise<ChatCheckout> {
    const repo = this.repoDir(project.id)
    const dir = this.chatDir(project.id)
    let fetchError: string | undefined
    try {
      await git(repo, ['fetch', '--quiet', 'origin'], 2 * 60_000, undefined, this.envOf(project.id))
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
      await retryOnLock(() => git(repo, ['worktree', 'prune']))
      await retryOnLock(() => git(repo, ['worktree', 'add', '--quiet', '--detach', dir, base]))
    }
    const commit = (await git(dir, ['rev-parse', 'HEAD'])).trim()
    return { dir, base, commit, fetchError }
  }

  /** Differences between the main branch and the ticket's worktree (or branch). */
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
      // From the worktree: includes the uncommitted changes.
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
      // Files created but not yet added do not show up in `git diff`.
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
      patch: patch.length > MAX_PATCH ? `${patch.slice(0, MAX_PATCH)}\n… (diff truncated)` : patch,
    }
  }

  async status(dir: string): Promise<number> {
    if (!existsSync(dir)) return 0
    return (await git(dir, ['status', '--porcelain'])).split('\n').filter(Boolean).length
  }
}
