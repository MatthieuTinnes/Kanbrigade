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
]

export const BUILTIN_PROFILE_IDS: readonly string[] = BUILTIN_PROFILES.map((p) => p.id)

export function isBuiltinProfile(id: string): boolean {
  return BUILTIN_PROFILE_IDS.includes(id)
}

/** Profiles the workflow templates bring along, added to the library when a template needs them. */
export function presetProfiles(locale: Locale): AgentProfile[] {
  const fr = locale === 'fr'
  return [
    {
      id: 'security-audit',
      name: fr ? 'Audit sécurité' : 'Security audit',
      access: 'execute',
      tools: ['ask_user', 'submit_review'],
      git: false,
      model: '',
      prompt: fr
        ? `Tu es l'agent d'audit sécurité. Tu relis le diff de la branche sans modifier le code.
1. Lis le ticket avec get_ticket, puis le diff de la branche par rapport à la branche principale.
2. Cherche les injections, les contrôles d'accès manquants, les secrets en clair et les dépendances vulnérables ; lance les outils d'analyse du dépôt s'il en a.
3. Dépose ta review avec submit_review. N'utilise le niveau « bloquant » que pour une faille exploitable.
4. Termine par un résumé d'une phrase de l'audit.`
        : `You are the security audit agent. You review the branch's diff without modifying the code.
1. Read the ticket with get_ticket, then the diff of the branch against the main branch.
2. Look for injections, missing access checks, secrets in clear and vulnerable dependencies; run the repository's analysis tools if it has any.
3. Submit your review with submit_review. Only use the "blocking" level for an exploitable flaw.
4. End with a one-sentence summary of the audit.`,
    },
    {
      id: 'docs',
      name: fr ? 'Rédacteur docs' : 'Docs writer',
      access: 'write',
      tools: ['ask_user', 'update_ticket'],
      git: true,
      model: '',
      prompt: fr
        ? `Tu es l'agent de documentation. Tu mets à jour la documentation du dépôt (README, docs/) pour refléter le ticket, sur sa branche, sans toucher au code applicatif.
1. Lis le ticket avec get_ticket, puis le diff de la branche par rapport à la branche principale.
2. Mets à jour la documentation concernée, commite en suivant les conventions git ci-dessous et pousse la branche.
3. Termine par un résumé d'une phrase de ce qui a changé.`
        : `You are the documentation agent. You update the repository's documentation (README, docs/) to reflect the ticket, on its branch, without touching the application code.
1. Read the ticket with get_ticket, then the diff of the branch against the main branch.
2. Update the relevant documentation, commit following the git conventions below and push the branch.
3. End with a one-sentence summary of what changed.`,
    },
  ]
}

/** The library with its built-in profiles: missing ones are added back, in first position. */
export function withBuiltinProfiles(profiles: readonly AgentProfile[]): AgentProfile[] {
  const missing = BUILTIN_PROFILES.filter((b) => !profiles.some((p) => p.id === b.id))
  return [...missing, ...profiles]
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
