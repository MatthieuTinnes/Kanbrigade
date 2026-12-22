import { aggregateCi, type CiState } from '@kanbrigade/shared'
import type { ForgeClient, PullRequestInfo } from '../forges/forge-client.js'

/** Result of the CI on the latest commit of a pull request. */
export interface CiResult {
  /** `pending` until every check is over, even if one failed already. */
  state: CiState
  failed: string[]
}

/** What the forge says during one pass: read once, whatever the number of automations. */
export class ForgeSnapshot {
  readonly #reads = new Map<string, Promise<unknown>>()

  constructor(readonly client: ForgeClient) {}

  #once<T>(key: string, read: () => Promise<T>): Promise<T> {
    let pending = this.#reads.get(key)
    if (!pending) {
      pending = read()
      this.#reads.set(key, pending)
    }
    return pending as Promise<T>
  }

  issues(filter: { label?: string; since?: string }) {
    const key = `issues:${filter.label ?? ''}:${filter.since ?? ''}`
    return this.#once(key, () => this.client.listIssues(filter))
  }

  pulls() {
    return this.#once('pulls', () => this.client.listPullRequests())
  }

  issue(number: number) {
    return this.#once(`issue:${number}`, () => this.client.getIssue(number))
  }

  pull(number: number) {
    return this.#once(`pull:${number}`, () => this.client.getPullRequest(number))
  }

  files(pr: number) {
    return this.#once(`files:${pr}`, () => this.client.changedFiles(pr))
  }

  commits(pr: number) {
    return this.#once(`commits:${pr}`, () => this.client.commits(pr))
  }

  comments(since: string) {
    return this.#once(`comments:${since}`, () => this.client.recentComments(since))
  }

  ci(pr: PullRequestInfo): Promise<CiResult> {
    return this.#once(`ci:${pr.number}@${pr.headSha}`, async () => {
      const checks = await this.client.checks(pr)
      const failed = checks.filter((c) => c.state === 'failure').map((c) => c.name)
      if (!checks.length) return { state: 'none', failed }
      const running =
        checks.some((c) => c.state === 'pending') || (await this.client.checksExpected(pr))
      return { state: running ? 'pending' : aggregateCi(checks), failed }
    })
  }
}
