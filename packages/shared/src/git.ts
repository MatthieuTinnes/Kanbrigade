import { z } from 'zod'
import type { Locale } from './locale.js'

/** Format of the agents' commit messages; `repo`: the one of the repository's commits. */
export const CommitFormat = z.enum(['conventional', 'gitmoji', 'conventional-gitmoji', 'repo'])
export type CommitFormat = z.infer<typeof CommitFormat>

/** The default language of the commits and PRs (an empty setting), named in each locale. */
export const DEFAULT_GIT_LANGUAGE: Record<Locale, string> = { fr: 'anglais', en: 'English' }

/** Languages suggested in the interface's language; any other language can be typed. */
export const GIT_LANGUAGE_SUGGESTIONS: Record<Locale, string[]> = {
  fr: ['anglais', 'français', 'espagnol', 'allemand', 'italien', 'portugais'],
  en: ['English', 'French', 'Spanish', 'German', 'Italian', 'Portuguese'],
}

/**
 * Whether a value may be handed to git as an argument (repository URL, branch): one starting
 * with a dash would be read as an option (`--upload-pack=…` runs a command).
 */
export const isGitArgument = (value: string) => !value.startsWith('-')

/**
 * Whether a repository URL names a remote repository (`https://`, `ssh://`, `git://`, or the
 * `user@host:path` form of SSH), not a path of the server (`/data/…`, `file://`, `../x`).
 */
export function isRemoteRepoUrl(url: string): boolean {
  const scheme = /^([a-z][a-z\d+.-]*):\/\//i.exec(url)?.[1]?.toLowerCase()
  if (scheme !== undefined) return ['https', 'http', 'ssh', 'git'].includes(scheme)
  // scp-like syntax: a host, then a colon before any slash (git's own rule); `::` is a transport.
  return /^([\w.-]+@)?[\w.-]+:(?!:)/.test(url)
}

/** Language of the commit messages and of the PR title and description, spelled out. */
const Language = z.string().trim().max(60)

const Email = z.union([z.literal(''), z.email('invalidEmail')])

export const GitSettings = z.object({
  /** Author of the agents' commits; empty: `user.name` from the server's git configuration. */
  userName: z.string().trim(),
  /** Empty: `user.email` from the server's git configuration. */
  userEmail: Email,
  commitFormat: CommitFormat,
  /** Empty: English (`DEFAULT_GIT_LANGUAGE`, spelled out in the language of the prompts). */
  language: Language,
})
export type GitSettings = z.infer<typeof GitSettings>

export const DEFAULT_GIT_SETTINGS: GitSettings = {
  userName: '',
  userEmail: '',
  commitFormat: 'conventional',
  language: '',
}

/** Git settings of a project: an empty field falls back to the application's one. */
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

/** Git settings of a project, completed by the application's ones (language: empty for English). */
export function resolveGitSettings(app: GitSettings, project: ProjectGitSettings): GitSettings {
  return {
    userName: project.userName || app.userName,
    userEmail: project.userEmail || app.userEmail,
    commitFormat: project.commitFormat || app.commitFormat,
    language: project.language || app.language,
  }
}
