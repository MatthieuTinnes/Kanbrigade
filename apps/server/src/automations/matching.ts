import { matchesGlob } from 'node:path'
import { MAIN_BRANCH_TOKEN, type FeedTrigger, type PullRequestFilters } from '@kanbrigade/shared'
import type { PullRequestInfo } from '../forges/forge-client.js'
import { bumpLevel } from './bump-level.js'

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export const matchesAccount = (login: string, list: readonly string[]) =>
  list.some((entry) => sameName(entry, login))

/** A branch name or a pattern, whose `*` also spans the slashes: `dependabot/*`. */
export function matchesBranch(branch: string, pattern: string): boolean {
  const source = pattern
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
  return new RegExp(`^${source}$`).test(branch)
}

const matchesBranches = (branch: string, list: readonly string[]) =>
  list.some((pattern) => matchesBranch(branch, pattern))

export const hasLabel = (labels: readonly string[], wanted: readonly string[]) =>
  wanted.some((label) => labels.some((l) => sameName(l, label)))

/** The word or phrase stands on its own in the text, whatever its case: `go` is not in `google`. */
function mentions(text: string, phrase: string): boolean {
  const words = phrase.split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const source = `(?<![\\p{L}\\p{N}])${words.join('\\s+')}(?![\\p{L}\\p{N}])`
  return new RegExp(source, 'iu').test(text)
}

/** Keywords and excluded keywords: empty, they set nothing aside. */
export function matchesKeywords(
  text: string,
  filters: Pick<FeedTrigger, 'keywords' | 'excludeKeywords'>,
): boolean {
  return (
    (!filters.keywords.length || filters.keywords.some((k) => mentions(text, k))) &&
    !filters.excludeKeywords.some((k) => mentions(text, k))
  )
}

/** Author and excluded authors: empty, they set nothing aside. */
export function matchesAuthors(
  author: string,
  filters: Pick<PullRequestFilters, 'authors' | 'excludeAuthors'>,
): boolean {
  return (
    (!filters.authors.length || matchesAccount(author, filters.authors)) &&
    !matchesAccount(author, filters.excludeAuthors)
  )
}

/** Every filter filled in must agree; the changed files are only read when the others do. */
export async function matchesPullRequest(
  pr: PullRequestInfo,
  filters: PullRequestFilters,
  project: { defaultBranch: string; hasTicket: boolean },
  changedFiles: () => Promise<string[]>,
): Promise<boolean> {
  const targets = filters.branches.map((b) => (b === MAIN_BRANCH_TOKEN ? project.defaultBranch : b))
  if (project.hasTicket && !filters.ticketPrs) return false
  if (!matchesAuthors(pr.author, filters)) return false
  if (filters.labels.length && !hasLabel(pr.labels, filters.labels)) return false
  if (targets.length && !targets.some((b) => matchesBranch(pr.baseBranch, b))) return false
  if (filters.sourceBranches.length && !matchesBranches(pr.headBranch, filters.sourceBranches)) {
    return false
  }
  if (matchesBranches(pr.headBranch, filters.excludeSourceBranches)) return false
  if (filters.levels.length && !filters.levels.includes(bumpLevel(pr.title, pr.body))) {
    return false
  }
  if (!filters.files.length) return true
  const files = await changedFiles()
  return files.some((file) => filters.files.some((glob) => matchesGlob(file, glob)))
}
