import { z } from 'zod'
import { TicketId } from './ticket.js'

export const PullRequestState = z.enum(['open', 'merged', 'closed'])
export type PullRequestState = z.infer<typeof PullRequestState>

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

/** État d'un jeton de forge, affiché dans les réglages. */
export const ForgeTokenStatus = z.object({
  forge: z.enum(['github', 'gitlab']),
  /** D'où vient le jeton : réglages, variable d'environnement ou `gh auth token`. */
  source: z.enum(['settings', 'env', 'cli']).optional(),
  ok: z.boolean(),
  login: z.string().optional(),
  error: z.string().optional(),
})
export type ForgeTokenStatus = z.infer<typeof ForgeTokenStatus>

/** Agrège l'état des jobs : un échec l'emporte, puis un job en cours. */
export function aggregateCi(checks: readonly CiCheck[]): CiState {
  const states = checks.map((c) => c.state).filter((s) => s !== 'skipped')
  if (states.includes('failure')) return 'failure'
  if (states.includes('pending')) return 'pending'
  return states.length ? 'success' : 'none'
}

export const CI_LABELS: Record<CiState, string> = {
  none: 'pas de CI',
  pending: 'CI en cours',
  success: 'CI ✓',
  failure: 'CI échouée',
}
