import { z } from 'zod'
import { AgentPrompts, DEFAULT_AGENT_PROMPTS } from './agent-prompts.js'
import { DEFAULT_GIT_SETTINGS, GitSettings } from './git.js'
import { HarnessId } from './harness.js'
import { DEFAULT_LOCALE, Locale } from './locale.js'
import { McpServerCatalog } from './mcp-server.js'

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
  /** Model of each harness at the application level; absent or empty: the harness's default. */
  harnessModels: z.partialRecord(HarnessId, z.string()),
  githubToken: z.string(),
  gitlabUrl: z.string(),
  gitlabToken: z.string(),
  ciPollMinutes: z.number().int().min(1),
  /** Starts the review agent when a ticket enters Review (auto-run projects); set per project. */
  autoReview: z.boolean(),
  /** Identity and conventions of the agents' commits and PRs, can be changed per project. */
  git: GitSettings,
  /** Role block of each agent's system prompt; empty: the default prompt. Overridable per project. */
  agentPrompts: AgentPrompts,
  /** External MCP servers the projects can give their agents; header and env values are secrets. */
  mcpServers: McpServerCatalog,
  /** Apprise API server, e.g. http://apprise:8000. */
  appriseUrl: z.string(),
  /** Apprise URLs (ntfy://, tgram://…): if set, stateless sending. */
  appriseUrls: z.string(),
  /** Otherwise, key of a configuration stored on the Apprise server. */
  appriseKey: z.string(),
  notifyOn: NotifyOn,
  /**
   * Server address as seen from the phone (local network, Tailscale…):
   * link of the APK QR code and of the notifications. Empty: the browser's address.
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
  mcpServers: [],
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

/** Settings sent back to the browser: tokens are never sent back in clear. */
export const PublicSettings = Settings.extend({
  githubToken: z.string(),
  gitlabToken: z.string(),
  appriseUrls: z.string(),
})
export type PublicSettings = z.infer<typeof PublicSettings>

export const UpdateSettingsBody = Settings.partial()
export type UpdateSettingsBody = z.infer<typeof UpdateSettingsBody>

/** Value shown in place of an already stored secret. */
export const SECRET_MASK = '••••••••'
