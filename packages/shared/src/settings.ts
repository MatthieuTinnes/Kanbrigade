import { z } from 'zod'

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
  parallelism: z.number().int().min(1).max(16),
  claudeModel: z.string(),
  codexModel: z.string(),
  githubToken: z.string(),
  gitlabUrl: z.string(),
  gitlabToken: z.string(),
  ciPollMinutes: z.number().int().min(1),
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
  parallelism: 4,
  claudeModel: '',
  codexModel: '',
  githubToken: '',
  gitlabUrl: '',
  gitlabToken: '',
  ciPollMinutes: 2,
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

export const AgentCliStatus = z.object({
  agent: z.enum(['claude', 'codex']),
  available: z.boolean(),
  version: z.string().optional(),
})
export type AgentCliStatus = z.infer<typeof AgentCliStatus>

/** Modèle proposé par le CLI d'un agent (le modèle par défaut correspond à un réglage vide). */
export const AgentModel = z.object({
  value: z.string(),
  label: z.string(),
  description: z.string().optional(),
})
export type AgentModel = z.infer<typeof AgentModel>

/** Listes vides si le CLI n'a pas pu être interrogé. */
export const AgentModels = z.object({
  claude: z.array(AgentModel),
  codex: z.array(AgentModel),
})
export type AgentModels = z.infer<typeof AgentModels>

/** Valeur affichée à la place d'un secret déjà enregistré. */
export const SECRET_MASK = '••••••••'
