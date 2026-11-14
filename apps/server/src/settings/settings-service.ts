import {
  BUILTIN_PROFILES,
  DEFAULT_SETTINGS,
  withBuiltinProfiles,
  type AgentProfile,
  type McpKeyValue,
  type McpServerConfig,
  SECRET_MASK,
  Settings,
  INSTANCE_SETTING_KEYS,
  isInstanceSetting,
  type InstanceSettingKey,
  type InstanceSettings,
  type PublicSettings,
  type UpdateSettingsBody,
} from '@kanbrigade/shared'
import { eq } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'
import type { Db } from '../db/client.js'
import { settings as settingsTable, userSettings } from '../db/schema.js'
import { HttpError } from '../lib/http-error.js'

const SECRET_KEYS = ['githubToken', 'gitlabToken'] as const

/** Settings from before the on-demand harnesses, carried over into `harnessModels`. */
const LEGACY_MODEL_KEYS = { claudeModel: 'claude', codexModel: 'codex' } as const

export interface UpdateOptions {
  /** May change the instance's settings; the others may only send them back unchanged. */
  admin: boolean
}

/**
 * Settings, as each user sees them: the instance's (`INSTANCE_SETTING_KEYS`, the `settings`
 * table, set by the administrators) completed by the user's own (`user_settings`).
 */
export class SettingsService {
  readonly #listeners: ((settings: Settings, userId: string) => void)[] = []
  readonly #guards: ((patch: UpdateSettingsBody, userId: string) => void)[] = []
  /** Stored values already reported as invalid, `<user>:<key>`: logged once. */
  readonly #reported = new Set<string>()

  constructor(
    private readonly db: Db,
    private readonly log?: Pick<FastifyBaseLogger, 'warn'>,
  ) {}

  /** Called after each change, with the settings of the user who made it. */
  onUpdate(listener: (settings: Settings, userId: string) => void) {
    this.#listeners.push(listener)
  }

  /** Checked before each change: throws to refuse it (a profile still in use, say). */
  guard(check: (patch: UpdateSettingsBody, userId: string) => void) {
    this.#guards.push(check)
  }

  /** The instance's settings, shared by every user. */
  instance(): InstanceSettings {
    const settings = this.forUser(undefined)
    return Object.fromEntries(
      INSTANCE_SETTING_KEYS.map((key) => [key, settings[key]]),
    ) as InstanceSettings
  }

  /** Settings of a user (undefined: the defaults for the user's part). */
  forUser(userId: string | undefined): Settings {
    const instance = this.db.select().from(settingsTable).all()
    const own =
      userId === undefined
        ? []
        : this.db.select().from(userSettings).where(eq(userSettings.userId, userId)).all()
    const stored: Record<string, unknown> = Object.fromEntries([
      ...own.filter((row) => !isInstanceSetting(row.key)).map((row) => [row.key, row.value]),
      ...instance.filter((row) => isInstanceSetting(row.key)).map((row) => [row.key, row.value]),
    ])
    const merged = { ...DEFAULT_SETTINGS, ...stored }
    merged.notifyOn = { ...DEFAULT_SETTINGS.notifyOn, ...(stored.notifyOn as object | undefined) }
    merged.git = { ...DEFAULT_SETTINGS.git, ...(stored.git as object | undefined) }
    merged.agentProfiles = withBuiltinProfiles(
      Array.isArray(stored.agentProfiles)
        ? (stored.agentProfiles as AgentProfile[])
        : legacyProfiles(stored.agentPrompts),
    )
    if (!('harnessModels' in stored)) {
      merged.harnessModels = Object.fromEntries(
        Object.entries(LEGACY_MODEL_KEYS)
          .filter(([key]) => typeof stored[key] === 'string' && stored[key])
          .map(([key, harness]) => [harness, stored[key] as string]),
      )
    }
    const parsed = Settings.safeParse(merged)
    if (parsed.success) return parsed.data
    // A stored value the schema no longer accepts: only that setting falls back to its default.
    const invalid = [
      ...new Set(
        parsed.error.issues.map((issue) => issue.path[0]).filter((key) => key !== undefined),
      ),
    ].map(String)
    for (const key of invalid) {
      const id = `${userId ?? ''}:${key}`
      if (this.#reported.has(id)) continue
      this.#reported.add(id)
      this.log?.warn({ user: userId, setting: key }, 'invalid stored setting: default value used')
    }
    const repaired = Settings.safeParse({
      ...merged,
      ...Object.fromEntries(
        invalid.map((key) => [key, DEFAULT_SETTINGS[key as keyof typeof DEFAULT_SETTINGS]]),
      ),
    })
    return repaired.success ? repaired.data : DEFAULT_SETTINGS
  }

  /** Settings of a user for the browser: the stored secrets are masked. */
  getPublic(userId: string): PublicSettings {
    const current = this.forUser(userId)
    for (const key of SECRET_KEYS) if (current[key]) current[key] = SECRET_MASK
    current.mcpServers = current.mcpServers.map(maskMcpServer)
    return current
  }

  /**
   * Saves a user's changes. The instance's settings are refused (403) to a non-admin who
   * changes them; sent back unchanged, as the settings page does, they are ignored.
   */
  update(userId: string, patch: UpdateSettingsBody, options: UpdateOptions): PublicSettings {
    const before = this.forUser(userId)
    const changed = (key: InstanceSettingKey) => {
      const value = patch[key]
      if (value === undefined || value === SECRET_MASK) return false
      return JSON.stringify(value) !== JSON.stringify(before[key])
    }
    if (!options.admin && INSTANCE_SETTING_KEYS.some(changed)) {
      throw new HttpError(403, 'Réglage de l’instance : réservé aux administrateurs')
    }
    for (const check of this.#guards) check(patch, userId)
    if (patch.mcpServers) {
      patch = { ...patch, mcpServers: unmaskServers(patch.mcpServers, before.mcpServers) }
    }
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue
      // The mask sent back by the browser means "unchanged".
      if ((SECRET_KEYS as readonly string[]).includes(key) && value === SECRET_MASK) continue
      if (isInstanceSetting(key)) {
        if (!options.admin) continue
        this.db
          .insert(settingsTable)
          .values({ key, value })
          .onConflictDoUpdate({ target: settingsTable.key, set: { value } })
          .run()
      } else {
        this.db
          .insert(userSettings)
          .values({ userId, key, value })
          .onConflictDoUpdate({ target: [userSettings.userId, userSettings.key], set: { value } })
          .run()
      }
    }
    const current = this.forUser(userId)
    for (const listener of this.#listeners) listener(current, userId)
    return this.getPublic(userId)
  }
}

/** Before the profile library, the application's role prompts were set on their own. */
function legacyProfiles(agentPrompts: unknown): AgentProfile[] {
  const prompts = (agentPrompts ?? {}) as Partial<Record<string, string>>
  return BUILTIN_PROFILES.map((profile) => ({ ...profile, prompt: prompts[profile.id] ?? '' }))
}

const mask = (entry: McpKeyValue): McpKeyValue =>
  entry.value ? { ...entry, value: SECRET_MASK } : entry

/** An MCP server of the catalog with its header and env values masked. */
export function maskMcpServer(server: McpServerConfig): McpServerConfig {
  return { ...server, headers: server.headers.map(mask), env: server.env.map(mask) }
}

/** Header and env values sent back masked keep their stored value (same server, same name). */
function unmaskServers(servers: McpServerConfig[], stored: McpServerConfig[]): McpServerConfig[] {
  return servers.map((server) => {
    const previous = stored.find((s) => s.name === server.name)
    const unmask = (entries: McpKeyValue[], old: McpKeyValue[] = []) =>
      entries.map((entry) =>
        entry.value === SECRET_MASK
          ? { ...entry, value: old.find((o) => o.name === entry.name)?.value ?? '' }
          : entry,
      )
    return {
      ...server,
      headers: unmask(server.headers, previous?.headers),
      env: unmask(server.env, previous?.env),
    }
  })
}
