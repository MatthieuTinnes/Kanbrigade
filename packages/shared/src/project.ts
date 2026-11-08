import { z } from 'zod'
import { AgentPrompts, DEFAULT_AGENT_PROMPTS } from './agent-prompts.js'
import { AgentKind } from './agent-run.js'
import { DEFAULT_PROJECT_GIT, ProjectGitSettings } from './git.js'
import { McpActivations } from './mcp-server.js'
import { DEFAULT_PROJECT_PREVIEW, ProjectPreview } from './preview.js'
import { SkillActivations } from './skill.js'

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
 * Model of each step, for the step's default agent. Empty: the model
 * set for that agent at the application level.
 */
export const RoleModels = z.object({
  spec: z.string(),
  dev: z.string(),
  review: z.string(),
})
export type RoleModels = z.infer<typeof RoleModels>

export const DEFAULT_ROLE_MODELS: RoleModels = { spec: '', dev: '', review: '' }

/** Automatic start of the review in a project; empty: the application setting. */
export const AutoReview = z.enum(['', 'on', 'off'])
export type AutoReview = z.infer<typeof AutoReview>

/** Days a ticket stays in Done before it is archived; 0: never archived automatically. */
export const ArchiveAfterDays = z.number().int().min(0).max(3650)
export const DEFAULT_ARCHIVE_AFTER_DAYS = 7

/** Does the review start by itself when a ticket enters Review? */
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
   * Installs mise if needed, then the Node, Python, Java… versions the repository requires
   * (`.nvmrc`, `.python-version`, `mise.toml`) before the dev and review agents.
   */
  mise: z.boolean(),
  /** Git identity and conventions of the agents; an empty field falls back to the app setting. */
  git: ProjectGitSettings,
  /** Role block of each agent's system prompt; empty: the application's setting. */
  agentPrompts: AgentPrompts,
  /** Roles that get each server of the MCP catalog (application settings). */
  mcpServers: McpActivations,
  /** Roles that get each skill of the library, installed in the agent's working folder. */
  skills: SkillActivations,
  /**
   * Installs the Android SDK (command-line tools, JDK 17) if needed, and gives it to the agents
   * (`ANDROID_HOME`, `JAVA_HOME`): Gradle downloads the project's platforms and build-tools there.
   */
  android: z.boolean(),
  /** How the tickets' app runs for a preview in the server's browser. */
  preview: ProjectPreview,
  /** Starts the column's agent when a ticket enters it. */
  autoRun: z.boolean(),
  /** With `autoRun`, also starts the review agent; otherwise Review waits for a manual start. */
  autoReview: AutoReview,
  /** Days in Done before a ticket is archived; 0: never. */
  archiveAfterDays: ArchiveAfterDays,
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
  /** Absent: the repository's default branch, read after the clone. */
  defaultBranch: z.string().trim().min(1).optional(),
  ticketStore: TicketStoreKind.default('kanbrigade'),
  /** Absent: the first installed harness for each step. */
  defaultAgents: DefaultAgents.optional(),
  models: RoleModels.default(DEFAULT_ROLE_MODELS),
  mise: z.boolean().default(false),
  git: ProjectGitSettings.default(DEFAULT_PROJECT_GIT),
  agentPrompts: AgentPrompts.default(DEFAULT_AGENT_PROMPTS),
  mcpServers: McpActivations.default({}),
  skills: SkillActivations.default({}),
  android: z.boolean().default(false),
  preview: ProjectPreview.default(DEFAULT_PROJECT_PREVIEW),
  autoRun: z.boolean().default(false),
  autoReview: AutoReview.default(''),
  archiveAfterDays: ArchiveAfterDays.default(DEFAULT_ARCHIVE_AFTER_DAYS),
})
export type CreateProjectBody = z.input<typeof CreateProjectBody>

/** Visibility of a repository created from Kanbrigade; "internal": GitLab or GitHub Enterprise. */
export const RepoVisibility = z.enum(['private', 'internal', 'public'])
export type RepoVisibility = z.infer<typeof RepoVisibility>

/** Creates the repository on the forge, then the project that clones it. */
export const CreateRepositoryBody = CreateProjectBody.omit({
  repoUrl: true,
  name: true,
  defaultBranch: true,
}).extend({
  forge: z.enum(['github', 'gitlab']),
  name: z.string().regex(/^[\w.-]{1,100}$/, 'Nom de dépôt invalide (lettres, chiffres, . _ -)'),
  /** GitHub organization or GitLab group (`group/subgroup`); empty: the token's account. */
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
  mcpServers: true,
  skills: true,
  android: true,
  preview: true,
  autoRun: true,
  autoReview: true,
  archiveAfterDays: true,
}).partial()
export type UpdateProjectBody = z.infer<typeof UpdateProjectBody>

export function detectForge(repoUrl: string): Forge {
  if (/github\.com[:/]/.test(repoUrl)) return 'github'
  if (/gitlab/.test(repoUrl)) return 'gitlab'
  return 'other'
}

/** Repository name derived from its URL: `git@github.com:me/notebook.git` → `notebook`. */
export function repoName(repoUrl: string): string {
  return (
    repoUrl
      .replace(/\/+$/, '')
      .split(/[/:]/)
      .pop()
      ?.replace(/\.git$/, '') ?? 'projet'
  )
}
