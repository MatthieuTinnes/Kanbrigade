import { z } from 'zod'
import { AgentPrompts, DEFAULT_AGENT_PROMPTS } from './agent-prompts.js'
import { DEFAULT_GIT_SETTINGS, GitSettings } from './git.js'
import { HarnessId } from './harness.js'
import { DEFAULT_LOCALE, Locale } from './locale.js'

export const NotifyOn = z.object({
  question: z.boolean(),
  apk: z.boolean(),
  pr: z.boolean(),
  review: z.boolean(),
  ciFailed: z.boolean(),
  ticketMoved: z.boolean(),
})
export type NotifyOn = z.infer<typeof NotifyOn>

export const Settings = z.object({
  /** Language of the interface and of the agents (not of the commits: see `git.language`). */
  language: Locale,
  parallelism: z.number().int().min(1).max(16),
  /** Modèle de chaque harnais au niveau de l'application ; absent ou vide : le défaut du harnais. */
  harnessModels: z.partialRecord(HarnessId, z.string()),
  githubToken: z.string(),
  gitlabUrl: z.string(),
  gitlabToken: z.string(),
  ciPollMinutes: z.number().int().min(1),
  /** Lance l'agent review quand un ticket entre en Review (projets en lancement auto), modifiable par projet. */
  autoReview: z.boolean(),
  /** Identité et conventions des commits et des PR des agents, modifiables par projet. */
  git: GitSettings,
  /** Role block of each agent's system prompt; empty: the default prompt. Overridable per project. */
  agentPrompts: AgentPrompts,
  /** Serveur Apprise API, ex. http://apprise:8000. */
  appriseUrl: z.string(),
  /** URLs Apprise (ntfy://, tgram://…) : si renseignées, envoi sans état. */
  appriseUrls: z.string(),
  /** Sinon, clé d'une configuration enregistrée sur le serveur Apprise. */
  appriseKey: z.string(),
  notifyOn: NotifyOn,
  /**
   * Adresse du serveur vue depuis le téléphone (réseau local, Tailscale…) :
   * lien du QR code de l'APK et des notifications. Vide : l'adresse du navigateur.
   */
  publicUrl: z.string(),
  authMode: z.enum(['password', 'proxy']),
})
export type Settings = z.infer<typeof Settings>

export const DEFAULT_SETTINGS: Settings = {
  language: DEFAULT_LOCALE,
  parallelism: 4,
  harnessModels: {},
  githubToken: '',
  gitlabUrl: '',
  gitlabToken: '',
  ciPollMinutes: 2,
  autoReview: true,
  git: DEFAULT_GIT_SETTINGS,
  agentPrompts: DEFAULT_AGENT_PROMPTS,
  appriseUrl: '',
  appriseUrls: '',
  appriseKey: 'kanbrigade',
  notifyOn: {
    question: true,
    apk: true,
    pr: true,
    review: true,
    ciFailed: true,
    ticketMoved: false,
  },
  publicUrl: '',
  authMode: 'password',
}

/** Réglages renvoyés au navigateur : les jetons ne sont jamais renvoyés en clair. */
export const PublicSettings = Settings.extend({
  githubToken: z.string(),
  gitlabToken: z.string(),
  appriseUrls: z.string(),
})
export type PublicSettings = z.infer<typeof PublicSettings>

export const UpdateSettingsBody = Settings.partial()
export type UpdateSettingsBody = z.infer<typeof UpdateSettingsBody>

/** Valeur affichée à la place d'un secret déjà enregistré. */
export const SECRET_MASK = '••••••••'
