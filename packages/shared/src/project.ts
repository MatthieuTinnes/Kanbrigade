import { z } from 'zod'
import { AgentPrompts, DEFAULT_AGENT_PROMPTS } from './agent-prompts.js'
import { AgentKind } from './agent-run.js'
import { DEFAULT_PROJECT_GIT, ProjectGitSettings } from './git.js'
import { DEFAULT_PROJECT_PREVIEW, ProjectPreview } from './preview.js'

export const ProjectId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/)
export type ProjectId = z.infer<typeof ProjectId>

export const Forge = z.enum(['github', 'gitlab', 'other'])
export type Forge = z.infer<typeof Forge>

export const TicketStoreKind = z.enum(['kanbrigade', 'repo'])
export type TicketStoreKind = z.infer<typeof TicketStoreKind>

export const DefaultAgents = z.object({
  spec: AgentKind,
  dev: AgentKind,
  review: AgentKind,
})
export type DefaultAgents = z.infer<typeof DefaultAgents>

/**
 * Modèle de chaque étape, pour l'agent par défaut de l'étape. Vide : le modèle
 * réglé pour cet agent au niveau de l'application.
 */
export const RoleModels = z.object({
  spec: z.string(),
  dev: z.string(),
  review: z.string(),
})
export type RoleModels = z.infer<typeof RoleModels>

export const DEFAULT_ROLE_MODELS: RoleModels = { spec: '', dev: '', review: '' }

/** Lancement automatique de la review dans un projet ; vide : le réglage de l'application. */
export const AutoReview = z.enum(['', 'on', 'off'])
export type AutoReview = z.infer<typeof AutoReview>

/** La review se lance-t-elle d'elle-même quand un ticket entre en Review ? */
export function resolveAutoReview(app: boolean, project: AutoReview): boolean {
  return project === '' ? app : project === 'on'
}

export const ProjectStatus = z.enum(['cloning', 'ready', 'error'])
export type ProjectStatus = z.infer<typeof ProjectStatus>

export const Project = z.object({
  id: ProjectId,
  name: z.string(),
  repoUrl: z.string(),
  forge: Forge,
  defaultBranch: z.string(),
  ticketStore: TicketStoreKind,
  defaultAgents: DefaultAgents,
  models: RoleModels,
  /**
   * Installe mise si besoin, puis les versions de Node, Python, Java… que demande le dépôt
   * (`.nvmrc`, `.python-version`, `mise.toml`) avant les agents dev et review.
   */
  mise: z.boolean(),
  /** Identité et conventions git des agents ; un champ vide reprend le réglage de l'application. */
  git: ProjectGitSettings,
  /** Role block of each agent's system prompt; empty: the application's setting. */
  agentPrompts: AgentPrompts,
  /**
   * Installe le SDK Android (command-line tools, JDK 17) si besoin, et le donne aux agents
   * (`ANDROID_HOME`, `JAVA_HOME`) : Gradle y télécharge les plateformes et build-tools du projet.
   */
  android: z.boolean(),
  /** How the tickets' app runs for a preview in the server's browser. */
  preview: ProjectPreview,
  /** Lance l'agent de la colonne quand un ticket y entre. */
  autoRun: z.boolean(),
  /** Avec `autoRun`, lance aussi l'agent review ; sinon la colonne Review attend un lancement manuel. */
  autoReview: AutoReview,
  status: ProjectStatus,
  error: z.string().optional(),
  createdAt: z.string(),
})
export type Project = z.infer<typeof Project>

export const ProjectSummary = Project.extend({
  ticketCount: z.number(),
  runningCount: z.number(),
  questionCount: z.number(),
  worktreeCount: z.number(),
})
export type ProjectSummary = z.infer<typeof ProjectSummary>

export const CreateProjectBody = z.object({
  repoUrl: z.string().min(1),
  name: z.string().min(1).optional(),
  /** Absente : la branche par défaut du dépôt, lue après le clone. */
  defaultBranch: z.string().trim().min(1).optional(),
  ticketStore: TicketStoreKind.default('kanbrigade'),
  /** Absent : le premier harnais installé pour chaque étape. */
  defaultAgents: DefaultAgents.optional(),
  models: RoleModels.default(DEFAULT_ROLE_MODELS),
  mise: z.boolean().default(false),
  git: ProjectGitSettings.default(DEFAULT_PROJECT_GIT),
  agentPrompts: AgentPrompts.default(DEFAULT_AGENT_PROMPTS),
  android: z.boolean().default(false),
  preview: ProjectPreview.default(DEFAULT_PROJECT_PREVIEW),
  autoRun: z.boolean().default(false),
  autoReview: AutoReview.default(''),
})
export type CreateProjectBody = z.input<typeof CreateProjectBody>

/** Visibilité d'un dépôt créé depuis Kanbrigade ; « interne » : GitLab ou organisation GitHub Enterprise. */
export const RepoVisibility = z.enum(['private', 'internal', 'public'])
export type RepoVisibility = z.infer<typeof RepoVisibility>

/** Crée le dépôt sur la forge, puis le projet qui le clone. */
export const CreateRepositoryBody = CreateProjectBody.omit({
  repoUrl: true,
  name: true,
  defaultBranch: true,
}).extend({
  forge: z.enum(['github', 'gitlab']),
  name: z.string().regex(/^[\w.-]{1,100}$/, 'Nom de dépôt invalide (lettres, chiffres, . _ -)'),
  /** Organisation GitHub ou groupe GitLab (`groupe/sous-groupe`) ; vide : le compte du jeton. */
  namespace: z.string().trim().optional(),
  description: z.string().trim().optional(),
  visibility: RepoVisibility.default('private'),
})
export type CreateRepositoryBody = z.input<typeof CreateRepositoryBody>

export const UpdateProjectBody = Project.pick({
  name: true,
  defaultBranch: true,
  defaultAgents: true,
  models: true,
  mise: true,
  git: true,
  agentPrompts: true,
  android: true,
  preview: true,
  autoRun: true,
  autoReview: true,
}).partial()
export type UpdateProjectBody = z.infer<typeof UpdateProjectBody>

export function detectForge(repoUrl: string): Forge {
  if (/github\.com[:/]/.test(repoUrl)) return 'github'
  if (/gitlab/.test(repoUrl)) return 'gitlab'
  return 'other'
}

/** Nom du dépôt déduit de son URL : `git@github.com:moi/carnet.git` → `carnet`. */
export function repoName(repoUrl: string): string {
  return (
    repoUrl
      .replace(/\/+$/, '')
      .split(/[/:]/)
      .pop()
      ?.replace(/\.git$/, '') ?? 'projet'
  )
}
