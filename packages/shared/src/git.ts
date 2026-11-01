import { z } from 'zod'
import type { Locale } from './locale.js'

/** Format des messages de commit des agents ; `repo` : celui des commits du dépôt. */
export const CommitFormat = z.enum(['conventional', 'gitmoji', 'conventional-gitmoji', 'repo'])
export type CommitFormat = z.infer<typeof CommitFormat>

/** Languages suggested in the interface's language; any other language can be typed. */
export const GIT_LANGUAGE_SUGGESTIONS: Record<Locale, string[]> = {
  fr: ['anglais', 'français', 'espagnol', 'allemand', 'italien', 'portugais'],
  en: ['English', 'French', 'Spanish', 'German', 'Italian', 'Portuguese'],
}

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
