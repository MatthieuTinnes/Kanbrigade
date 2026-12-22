import { z } from 'zod'
import { AgentRole, type Workflow } from './column.js'
import { Effort, HarnessId } from './harness.js'
import type { Locale } from './locale.js'

/** What an agent may do to the repository: read it, also run commands, or change it. */
export const RepoAccess = z.enum(['read', 'execute', 'write'])
export type RepoAccess = z.infer<typeof RepoAccess>

/**
 * Tools of the platform MCP server a profile may get; `get_ticket` and `get_attachment` are
 * always given.
 */
export const PlatformTool = z.enum([
  'ask_user',
  'update_ticket',
  'set_pull_request',
  'submit_review',
])
export type PlatformTool = z.infer<typeof PlatformTool>

/** What an agent does: its rights on the repository, its tools and its instructions. */
export const AgentProfile = z
  .object({
    id: AgentRole,
    name: z.string().trim().min(1).max(60),
    access: RepoAccess,
    tools: z.array(PlatformTool),
    /** Commits and pushes the ticket's branch: the git conventions join its prompt. */
    git: z.boolean(),
    /** Harness of the projects that pick none; absent: the first installed one. */
    harness: HarnessId.optional(),
    /** Model for its harness; empty: the application's model of the harness. */
    model: z.string(),
    /** Reasoning effort for its harness; absent or empty: the application's one for the harness. */
    effort: Effort.optional(),
    /** Role block of the system prompt; empty: the default of a built-in profile. */
    prompt: z.string().max(20_000),
  })
  .superRefine((profile, ctx) => {
    if (profile.access === 'write') return
    if (profile.git) {
      ctx.addIssue({
        code: 'custom',
        path: ['git'],
        message: 'profilePushNeedsWrite',
      })
    }
    if (profile.tools.includes('set_pull_request')) {
      ctx.addIssue({
        code: 'custom',
        path: ['tools'],
        message: 'profilePullRequestNeedsWrite',
      })
    }
  })
export type AgentProfile = z.infer<typeof AgentProfile>

export const AgentProfiles = z.array(AgentProfile).superRefine((profiles, ctx) => {
  const seen = new Set<string>()
  profiles.forEach((profile, index) => {
    if (seen.has(profile.id)) {
      ctx.addIssue({
        code: 'custom',
        path: [index, 'id'],
        message: 'profileDuplicate',
        params: { id: profile.id },
      })
    }
    seen.add(profile.id)
  })
})
export type AgentProfiles = z.infer<typeof AgentProfiles>

/** Profiles every installation has: they can be changed and reset, not deleted. */
export const BUILTIN_PROFILES: readonly AgentProfile[] = [
  {
    id: 'spec',
    name: 'Spec',
    access: 'read',
    tools: ['ask_user', 'update_ticket'],
    git: false,
    model: '',
    prompt: '',
  },
  {
    id: 'dev',
    name: 'Dev',
    access: 'write',
    tools: ['ask_user', 'update_ticket', 'set_pull_request'],
    git: true,
    model: '',
    prompt: '',
  },
  {
    id: 'review',
    name: 'Review',
    access: 'execute',
    tools: ['ask_user', 'submit_review'],
    git: false,
    model: '',
    prompt: '',
  },
  {
    id: 'docs',
    name: 'Docs',
    access: 'write',
    tools: ['ask_user', 'update_ticket'],
    git: true,
    model: '',
    prompt: '',
  },
  {
    id: 'security-audit',
    name: 'Security audit',
    access: 'execute',
    tools: ['ask_user', 'submit_review'],
    git: false,
    model: '',
    prompt: '',
  },
  {
    // Reads the pull requests of outsiders: read only, their code never runs on the server.
    id: 'pr-review',
    name: 'PR reviewer',
    access: 'read',
    tools: ['submit_review'],
    git: false,
    model: '',
    prompt: '',
  },
  {
    // Default of the reports: reads the repository, changes and runs nothing.
    id: 'analyst',
    name: 'Analyst',
    access: 'read',
    tools: ['ask_user'],
    git: false,
    model: '',
    prompt: '',
  },
]

export const BUILTIN_PROFILE_IDS: readonly string[] = BUILTIN_PROFILES.map((p) => p.id)

export function isBuiltinProfile(id: string): boolean {
  return BUILTIN_PROFILE_IDS.includes(id)
}

/** French names of the built-in profiles whose name is not the same in both languages. */
const FRENCH_NAMES: Partial<Record<string, string>> = {
  'security-audit': 'Audit sécurité',
  'pr-review': 'Relecteur de PR',
  analyst: 'Analyste',
}

/** Name of a profile as people read it: a built-in one follows the language until it is renamed. */
export function profileName(profile: Pick<AgentProfile, 'id' | 'name'>, locale: Locale): string {
  const original = findProfile(BUILTIN_PROFILES, profile.id)?.name
  const french = locale === 'fr' && profile.name === original && FRENCH_NAMES[profile.id]
  return french || profile.name
}

/**
 * A built-in profile as it joins a library: with the harness and the model of the other profiles
 * when they all have the same, rather than a default the user moved away from.
 */
function builtinForLibrary(builtin: AgentProfile, library: readonly AgentProfile[]): AgentProfile {
  const [first] = library
  if (!first) return builtin
  const { harness, model } = first
  const same = library.every((p) => p.harness === harness && p.model === model)
  return same ? { ...builtin, ...(harness && { harness }), model } : builtin
}

/** The library with its built-in profiles first, in their order: the missing ones are added. */
export function withBuiltinProfiles(profiles: readonly AgentProfile[]): AgentProfile[] {
  return [
    ...BUILTIN_PROFILES.map((b) => findProfile(profiles, b.id) ?? builtinForLibrary(b, profiles)),
    ...profiles.filter((p) => !isBuiltinProfile(p.id)),
  ]
}

export function findProfile(
  profiles: readonly AgentProfile[],
  id: string,
): AgentProfile | undefined {
  return profiles.find((p) => p.id === id)
}

/**
 * Columns where the ticket's branch carries code: from the first column whose agent pushes the
 * branch, up to the end column (excluded). The forges are polled for those tickets.
 */
export function codeColumns(workflow: Workflow, profiles: readonly AgentProfile[]): string[] {
  const first = workflow.columns.findIndex(
    (c) => c.agent !== undefined && findProfile(profiles, c.agent)?.git,
  )
  if (first < 0) return []
  return workflow.columns
    .slice(first)
    .map((c) => c.id)
    .filter((id) => id !== workflow.done)
}
