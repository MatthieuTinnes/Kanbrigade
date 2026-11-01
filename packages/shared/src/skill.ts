import { z } from 'zod'
import { McpRole } from './mcp-server.js'

/**
 * Agent Skills (https://agentskills.io): a folder holding a `SKILL.md` whose frontmatter gives
 * `name` and `description`, plus optional scripts and resources.
 */

/** Name of a skill: lowercase letters, digits and single hyphens, as the format requires. */
export const SKILL_NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/
export const SkillName = z.string().min(1).max(64).regex(SKILL_NAME_PATTERN)
export type SkillName = z.infer<typeof SkillName>

export const MAX_SKILL_DESCRIPTION_LENGTH = 1024

/** Who a library skill is given to: the three steps and the chat agent, like the MCP servers. */
export const SkillRole = McpRole
export type SkillRole = McpRole

/** Roles of a project that get each library skill, by skill name. Absent: none. */
export const SkillActivations = z.record(z.string(), z.array(SkillRole))
export type SkillActivations = z.infer<typeof SkillActivations>

/** Library skills a project enables for a role. */
export function enabledSkills(
  library: readonly string[],
  activations: SkillActivations,
  role: SkillRole,
): string[] {
  return library.filter((name) => activations[name]?.includes(role))
}

/** Size limit of an uploaded zip archive. */
export const MAX_SKILL_ARCHIVE_SIZE = 20 * 1024 * 1024

/** Where a skill comes from. */
export const SkillSource = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('git'),
    url: z.string(),
    /** Branch, tag or commit; empty: the repository's default branch. */
    ref: z.string(),
    /** Folder of the skill in the repository; empty: its root. */
    path: z.string(),
    /** Commit imported last. */
    commit: z.string(),
  }),
  z.object({ type: z.literal('zip') }),
  z.object({ type: z.literal('editor') }),
])
export type SkillSource = z.infer<typeof SkillSource>
export type SkillSourceType = SkillSource['type']

export const Skill = z.object({
  name: SkillName,
  description: z.string(),
  source: SkillSource,
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Skill = z.infer<typeof Skill>

/** A skill with its `SKILL.md` and the list of its files, for the editor. */
export const SkillDetail = Skill.extend({
  content: z.string(),
  /** Paths relative to the skill's folder, `SKILL.md` included. */
  files: z.array(z.string()),
})
export type SkillDetail = z.infer<typeof SkillDetail>

/** Creates a skill, or rewrites its `SKILL.md`, from the editor. */
export const SkillContentBody = z.object({ content: z.string().min(1) })
export type SkillContentBody = z.infer<typeof SkillContentBody>

export const GitSkillsBody = z.object({
  url: z.string().trim().min(1),
  ref: z.string().trim().default(''),
  /** Folder to look into; empty: the whole repository. */
  path: z.string().trim().default(''),
})
export type GitSkillsBody = z.input<typeof GitSkillsBody>

/** A `SKILL.md` found in a repository. */
export const GitSkillCandidate = z.object({
  /** Folder of the skill in the repository. */
  path: z.string(),
  name: z.string(),
  description: z.string(),
  /** Why it cannot be imported (invalid `SKILL.md`). */
  error: z.string().optional(),
  /** A skill of the library already has this name. */
  exists: z.boolean(),
})
export type GitSkillCandidate = z.infer<typeof GitSkillCandidate>

export const GitSkillScan = z.object({
  /** Commit read. */
  commit: z.string(),
  skills: z.array(GitSkillCandidate),
})
export type GitSkillScan = z.infer<typeof GitSkillScan>

export const ImportGitSkillsBody = GitSkillsBody.extend({
  /** Folders of the skills to import, among those of the scan. */
  paths: z.array(z.string()).min(1),
})
export type ImportGitSkillsBody = z.input<typeof ImportGitSkillsBody>

/** Starting point of the editor for a new skill. */
export const SKILL_TEMPLATE = `---
name: my-skill
description: What the skill does and when the agent should use it.
---

# My skill

Instructions for the agent.
`
