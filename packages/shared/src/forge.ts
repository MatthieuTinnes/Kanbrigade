import { z } from 'zod'
import { HarnessStatus } from './harness.js'
import type { Locale } from './locale.js'
import { TicketId } from './ticket.js'

export const PullRequestState = z.enum(['open', 'merged', 'closed'])
export type PullRequestState = z.infer<typeof PullRequestState>

/** State of a PR in each language: used by the interface and by the agents' ticket summary. */
export const PR_STATE_LABELS: Record<Locale, Record<PullRequestState, string>> = {
  fr: { open: 'ouverte', merged: 'fusionnée', closed: 'fermée' },
  en: { open: 'open', merged: 'merged', closed: 'closed' },
}

/** Aggregated CI state on the PR's latest commit. */
export const CiState = z.enum(['none', 'pending', 'success', 'failure'])
export type CiState = z.infer<typeof CiState>

export const CiCheckState = z.enum(['pending', 'success', 'failure', 'skipped'])
export type CiCheckState = z.infer<typeof CiCheckState>

/** A CI job (GitHub check run, commit status or GitLab job). */
export const CiCheck = z.object({
  name: z.string(),
  state: CiCheckState,
  url: z.string().optional(),
})
export type CiCheck = z.infer<typeof CiCheck>

/** APK extracted from a CI artifact, served by the platform. */
export const Apk = z.object({
  /** File name in the artifact (`app-debug.apk`). */
  fileName: z.string(),
  size: z.number(),
  /** PR commit that produced the APK. */
  sha: z.string(),
  /** Download path, relative to the server's origin. */
  downloadPath: z.string(),
  readyAt: z.string(),
})
export type Apk = z.infer<typeof Apk>

/**
 * APK built by the dev agent in the ticket's worktree (Android project with the SDK), served
 * by the platform like the CI ones. `sha`: the worktree commit at build time.
 */
export const DevApk = Apk.extend({ projectId: z.string(), ticketId: TicketId })
export type DevApk = z.infer<typeof DevApk>

/** Tracking of a PR/MR through the forge API: state, CI and APKs. */
export const TicketForgeStatus = z.object({
  projectId: z.string(),
  ticketId: TicketId,
  url: z.string(),
  number: z.number(),
  state: PullRequestState,
  draft: z.boolean(),
  title: z.string().optional(),
  headSha: z.string().optional(),
  ci: CiState,
  checks: z.array(CiCheck),
  apk: Apk.optional(),
  checkedAt: z.string(),
  /** Last error of the forge API (missing token, repository not found…). */
  error: z.string().optional(),
})
export type TicketForgeStatus = z.infer<typeof TicketForgeStatus>

export const ForgeKind = z.enum(['github', 'gitlab'])
export type ForgeKind = z.infer<typeof ForgeKind>

/** CLI of each forge: the agents use it to open PRs/MRs. */
export const FORGE_CLIS: Record<ForgeKind, { command: 'gh' | 'glab'; name: string }> = {
  github: { command: 'gh', name: 'GitHub CLI' },
  gitlab: { command: 'glab', name: 'GitLab CLI' },
}

/** CLI of a forge on the server: installed on demand, like the harnesses. */
export const ForgeCli = z.object({
  forge: ForgeKind,
  status: HarnessStatus,
  /** Installed version. */
  version: z.string().optional(),
  /** Version this version of Kanbrigade installs. */
  targetVersion: z.string(),
  /** Already present on the server, outside Kanbrigade: nothing to install. */
  system: z.boolean(),
  /** Failure of the last install. */
  error: z.string().optional(),
  /** What it takes on the disk, once measured (mise: with the tool versions it installed). */
  sizeBytes: z.number().optional(),
})
export type ForgeCli = z.infer<typeof ForgeCli>

/** State of a forge's CLI on the server. */
export const ForgeCliState = z.enum(['absent', 'disconnected', 'connected'])
export type ForgeCliState = z.infer<typeof ForgeCliState>

/** State of a forge token, shown in the settings. */
export const ForgeTokenStatus = z.object({
  forge: ForgeKind,
  /** Where the token comes from: settings, environment variable or `gh auth token`. */
  source: z.enum(['settings', 'env', 'cli']).optional(),
  ok: z.boolean(),
  login: z.string().optional(),
  error: z.string().optional(),
  /** `gh` or `glab`: installed, and logged in to the forge (readable token). */
  cli: ForgeCliState,
  /** Host the CLI logs in to (`github.com`, or the settings' GitLab instance). */
  cliHost: z.string(),
})
export type ForgeTokenStatus = z.infer<typeof ForgeTokenStatus>

/** Repository reachable with a forge's token, offered when adding a project. */
export const ForgeRepository = z.object({
  forge: ForgeKind,
  /** `me/notebook`, `group/subgroup/project`. */
  fullName: z.string(),
  /** HTTPS clone URL. */
  repoUrl: z.string(),
  defaultBranch: z.string().optional(),
  description: z.string().optional(),
  private: z.boolean(),
  /** Last activity. */
  updatedAt: z.string().optional(),
  /** Kanbrigade project that already clones this repository. */
  projectId: z.string().optional(),
})
export type ForgeRepository = z.infer<typeof ForgeRepository>

/** Repositories of the connected forges; a forge without a token is not listed. */
export const ForgeRepositories = z.object({
  repositories: z.array(ForgeRepository),
  /** Connected forges whose list could not be read. */
  errors: z.array(z.object({ forge: ForgeKind, error: z.string() })),
})
export type ForgeRepositories = z.infer<typeof ForgeRepositories>

/** Aggregates the state of the jobs: a failure wins, then a running job. */
export function aggregateCi(checks: readonly CiCheck[]): CiState {
  const states = checks.map((c) => c.state).filter((s) => s !== 'skipped')
  if (states.includes('failure')) return 'failure'
  if (states.includes('pending')) return 'pending'
  return states.length ? 'success' : 'none'
}
