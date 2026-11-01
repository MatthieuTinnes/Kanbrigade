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

/** État agrégé de la CI sur le dernier commit de la PR. */
export const CiState = z.enum(['none', 'pending', 'success', 'failure'])
export type CiState = z.infer<typeof CiState>

export const CiCheckState = z.enum(['pending', 'success', 'failure', 'skipped'])
export type CiCheckState = z.infer<typeof CiCheckState>

/** Un job de CI (check run GitHub, statut de commit ou job GitLab). */
export const CiCheck = z.object({
  name: z.string(),
  state: CiCheckState,
  url: z.string().optional(),
})
export type CiCheck = z.infer<typeof CiCheck>

/** APK extrait d'un artefact de CI, servi par la plateforme. */
export const Apk = z.object({
  /** Nom du fichier dans l'artefact (`app-debug.apk`). */
  fileName: z.string(),
  size: z.number(),
  /** Commit de la PR qui a produit l'APK. */
  sha: z.string(),
  /** Chemin de téléchargement, relatif à l'origine du serveur. */
  downloadPath: z.string(),
  readyAt: z.string(),
})
export type Apk = z.infer<typeof Apk>

/**
 * APK construit par l'agent dev dans le worktree du ticket (projet Android avec le SDK), servi
 * par la plateforme comme ceux de la CI. `sha` : le commit du worktree au moment du build.
 */
export const DevApk = Apk.extend({ projectId: z.string(), ticketId: TicketId })
export type DevApk = z.infer<typeof DevApk>

/** Suivi d'une PR/MR par l'API de la forge : état, CI et APK. */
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
  /** Dernière erreur de l'API de la forge (jeton manquant, dépôt introuvable…). */
  error: z.string().optional(),
})
export type TicketForgeStatus = z.infer<typeof TicketForgeStatus>

export const ForgeKind = z.enum(['github', 'gitlab'])
export type ForgeKind = z.infer<typeof ForgeKind>

/** CLI de chaque forge : les agents s'en servent pour ouvrir les PR/MR. */
export const FORGE_CLIS: Record<ForgeKind, { command: 'gh' | 'glab'; name: string }> = {
  github: { command: 'gh', name: 'GitHub CLI' },
  gitlab: { command: 'glab', name: 'GitLab CLI' },
}

/** CLI d'une forge sur le serveur : installé à la demande, comme les harnais. */
export const ForgeCli = z.object({
  forge: ForgeKind,
  status: HarnessStatus,
  /** Version installée. */
  version: z.string().optional(),
  /** Version qu'installe cette version de Kanbrigade. */
  targetVersion: z.string(),
  /** Déjà présent sur le serveur, hors de Kanbrigade : rien à installer. */
  system: z.boolean(),
  /** Échec de la dernière installation. */
  error: z.string().optional(),
})
export type ForgeCli = z.infer<typeof ForgeCli>

/** État du CLI d'une forge sur le serveur. */
export const ForgeCliState = z.enum(['absent', 'disconnected', 'connected'])
export type ForgeCliState = z.infer<typeof ForgeCliState>

/** État d'un jeton de forge, affiché dans les réglages. */
export const ForgeTokenStatus = z.object({
  forge: ForgeKind,
  /** D'où vient le jeton : réglages, variable d'environnement ou `gh auth token`. */
  source: z.enum(['settings', 'env', 'cli']).optional(),
  ok: z.boolean(),
  login: z.string().optional(),
  error: z.string().optional(),
  /** `gh` ou `glab` : installé, et connecté à la forge (jeton lisible). */
  cli: ForgeCliState,
  /** Hôte auquel le CLI se connecte (`github.com`, ou l'instance GitLab des réglages). */
  cliHost: z.string(),
})
export type ForgeTokenStatus = z.infer<typeof ForgeTokenStatus>

/** Dépôt accessible avec le jeton d'une forge, proposé à l'ajout d'un projet. */
export const ForgeRepository = z.object({
  forge: ForgeKind,
  /** `moi/carnet`, `groupe/sous-groupe/projet`. */
  fullName: z.string(),
  /** URL HTTPS de clone. */
  repoUrl: z.string(),
  defaultBranch: z.string().optional(),
  description: z.string().optional(),
  private: z.boolean(),
  /** Dernière activité. */
  updatedAt: z.string().optional(),
  /** Projet Kanbrigade qui clone déjà ce dépôt. */
  projectId: z.string().optional(),
})
export type ForgeRepository = z.infer<typeof ForgeRepository>

/** Dépôts des forges connectées ; une forge sans jeton n'est pas listée. */
export const ForgeRepositories = z.object({
  repositories: z.array(ForgeRepository),
  /** Forges connectées dont la liste n'a pas pu être lue. */
  errors: z.array(z.object({ forge: ForgeKind, error: z.string() })),
})
export type ForgeRepositories = z.infer<typeof ForgeRepositories>

/** Agrège l'état des jobs : un échec l'emporte, puis un job en cours. */
export function aggregateCi(checks: readonly CiCheck[]): CiState {
  const states = checks.map((c) => c.state).filter((s) => s !== 'skipped')
  if (states.includes('failure')) return 'failure'
  if (states.includes('pending')) return 'pending'
  return states.length ? 'success' : 'none'
}
