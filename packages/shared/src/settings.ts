import { z } from 'zod'
import { AgentProfiles, BUILTIN_PROFILES } from './agent-profile.js'
import { DEFAULT_GIT_SETTINGS, GitSettings } from './git.js'
import { Effort, HarnessId } from './harness.js'
import { DEFAULT_LOCALE, Locale } from './locale.js'
import { McpServerCatalog } from './mcp-server.js'

export const NotifyOn = z.object({
  question: z.boolean(),
  apk: z.boolean(),
  pr: z.boolean(),
  review: z.boolean(),
  ciFailed: z.boolean(),
  ticketMoved: z.boolean(),
  /**
   * Automations: merge to approve or done, failure, limit reached. One with its own choices
   * (`AutomationNotify`) follows neither this nor `question`.
   */
  automation: z.boolean(),
})
export type NotifyOn = z.infer<typeof NotifyOn>

export const Settings = z.object({
  /** Language of the interface and of the agents (not of the commits: see `git.language`). */
  language: Locale,
  parallelism: z.number().int().min(1).max(16),
  /** Agents one user may have running at once, within `parallelism`; 0: no limit of their own. */
  maxRunsPerUser: z.number().int().min(0).max(16),
  /** Model of each harness at the application level; absent or empty: the harness's default. */
  harnessModels: z.partialRecord(HarnessId, z.string()),
  /** Reasoning effort of each harness for the application; absent or empty: the model's default. */
  harnessEfforts: z.partialRecord(HarnessId, Effort),
  githubToken: z.string(),
  gitlabUrl: z.string(),
  gitlabToken: z.string(),
  ciPollMinutes: z.number().int().min(1),
  /** Identity and conventions of the agents' commits and PRs, can be changed per project. */
  git: GitSettings,
  /** Library of agent profiles the projects' columns launch; the built-in ones always included. */
  agentProfiles: AgentProfiles,
  /** External MCP servers the projects can give their agents; header and env values are secrets. */
  mcpServers: McpServerCatalog,
  /** Events sent to the user's devices (Web Push) and webhooks. */
  notifyOn: NotifyOn,
  /**
   * Web address of the application (local network, Tailscale, reverse proxy…), used in the
   * generated links: webhook notifications (no link when empty) and APK QR code (the browser's
   * address when empty).
   */
  publicUrl: z.string(),
})
export type Settings = z.infer<typeof Settings>

/**
 * Settings of the whole instance, set by the administrators in the multi-user mode; every other
 * setting, forge tokens included, is each user's own.
 */
export const INSTANCE_SETTING_KEYS = [
  'parallelism',
  'maxRunsPerUser',
  'ciPollMinutes',
  'publicUrl',
] as const satisfies readonly (keyof Settings)[]
export type InstanceSettingKey = (typeof INSTANCE_SETTING_KEYS)[number]
export type InstanceSettings = Pick<Settings, InstanceSettingKey>

export const isInstanceSetting = (key: string): key is InstanceSettingKey =>
  (INSTANCE_SETTING_KEYS as readonly string[]).includes(key)

export const DEFAULT_SETTINGS: Settings = {
  language: DEFAULT_LOCALE,
  parallelism: 4,
  maxRunsPerUser: 0,
  harnessModels: {},
  harnessEfforts: {},
  githubToken: '',
  gitlabUrl: '',
  gitlabToken: '',
  ciPollMinutes: 2,
  git: DEFAULT_GIT_SETTINGS,
  agentProfiles: [...BUILTIN_PROFILES],
  mcpServers: [],
  notifyOn: {
    question: true,
    apk: true,
    pr: true,
    review: true,
    ciFailed: true,
    ticketMoved: false,
    automation: true,
  },
  publicUrl: '',
}

/** Settings sent back to the browser: tokens are never sent back in clear. */
export const PublicSettings = Settings.extend({
  githubToken: z.string(),
  gitlabToken: z.string(),
})
export type PublicSettings = z.infer<typeof PublicSettings>

export const UpdateSettingsBody = Settings.partial()
export type UpdateSettingsBody = z.infer<typeof UpdateSettingsBody>

/** Value shown in place of an already stored secret. */
export const SECRET_MASK = '••••••••'
