import { z } from 'zod'

/** Format des messages de commit des agents ; `repo` : celui des commits du dépôt. */
export const CommitFormat = z.enum(['conventional', 'gitmoji', 'conventional-gitmoji', 'repo'])
export type CommitFormat = z.infer<typeof CommitFormat>

export const COMMIT_FORMAT_LABELS: Record<CommitFormat, string> = {
  conventional: 'Conventional Commits',
  gitmoji: 'gitmoji',
  'conventional-gitmoji': 'Conventional Commits avec gitmoji',
  repo: 'Celui du dépôt',
}

/** Langues proposées à la saisie ; toute autre langue peut être écrite. */
export const GIT_LANGUAGE_SUGGESTIONS = [
  'anglais',
  'français',
  'espagnol',
  'allemand',
  'italien',
  'portugais',
]

/** Langue des messages de commit, du titre et de la description des PR, en toutes lettres. */
const Language = z.string().trim().max(60)

const Email = z.union([z.literal(''), z.email('Adresse e-mail invalide')])

export const GitSettings = z.object({
  /** Auteur des commits des agents ; vide : `user.name` de la configuration git du serveur. */
  userName: z.string().trim(),
  /** Vide : `user.email` de la configuration git du serveur. */
  userEmail: Email,
  commitFormat: CommitFormat,
  /** Vide : l'anglais. */
  language: Language,
})
export type GitSettings = z.infer<typeof GitSettings>

export const DEFAULT_GIT_SETTINGS: GitSettings = {
  userName: '',
  userEmail: '',
  commitFormat: 'conventional',
  language: 'anglais',
}

/** Réglages git d'un projet : un champ vide reprend celui de l'application. */
export const ProjectGitSettings = z.object({
  userName: z.string().trim(),
  userEmail: Email,
  commitFormat: z.union([z.literal(''), CommitFormat]),
  language: Language,
})
export type ProjectGitSettings = z.infer<typeof ProjectGitSettings>

export const DEFAULT_PROJECT_GIT: ProjectGitSettings = {
  userName: '',
  userEmail: '',
  commitFormat: '',
  language: '',
}

/** Réglages git d'un projet, complétés par ceux de l'application. */
export function resolveGitSettings(app: GitSettings, project: ProjectGitSettings): GitSettings {
  return {
    userName: project.userName || app.userName,
    userEmail: project.userEmail || app.userEmail,
    commitFormat: project.commitFormat || app.commitFormat,
    language: project.language || app.language || DEFAULT_GIT_SETTINGS.language,
  }
}
