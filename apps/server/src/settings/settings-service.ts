import {
  DEFAULT_SETTINGS,
  type McpKeyValue,
  type McpServerConfig,
  SECRET_MASK,
  Settings,
  type PublicSettings,
  type UpdateSettingsBody,
} from '@kanbrigade/shared'
import type { Db } from '../db/client.js'
import { settings as settingsTable } from '../db/schema.js'

const SECRET_KEYS = ['githubToken', 'gitlabToken', 'appriseUrls'] as const

/** Settings from before the on-demand harnesses, carried over into `harnessModels`. */
const LEGACY_MODEL_KEYS = { claudeModel: 'claude', codexModel: 'codex' } as const

export class SettingsService {
  readonly #listeners: ((settings: Settings) => void)[] = []

  constructor(private readonly db: Db) {}

  /** Called after each change of the settings. */
  onUpdate(listener: (settings: Settings) => void) {
    this.#listeners.push(listener)
  }

  get(): Settings {
    const stored = Object.fromEntries(
      this.db
        .select()
        .from(settingsTable)
        .all()
        .map((row) => [row.key, row.value]),
    )
    const merged = { ...DEFAULT_SETTINGS, ...stored }
    merged.notifyOn = { ...DEFAULT_SETTINGS.notifyOn, ...(stored.notifyOn as object | undefined) }
    merged.git = { ...DEFAULT_SETTINGS.git, ...(stored.git as object | undefined) }
    merged.agentPrompts = {
      ...DEFAULT_SETTINGS.agentPrompts,
      ...(stored.agentPrompts as object | undefined),
    }
    if (!('harnessModels' in stored)) {
      merged.harnessModels = Object.fromEntries(
        Object.entries(LEGACY_MODEL_KEYS)
          .filter(([key]) => typeof stored[key] === 'string' && stored[key])
          .map(([key, harness]) => [harness, stored[key] as string]),
      )
    }
    const parsed = Settings.safeParse(merged)
    return parsed.success ? parsed.data : DEFAULT_SETTINGS
  }

  /** Settings for the browser: the stored secrets are masked. */
  getPublic(): PublicSettings {
    const current = this.get()
    for (const key of SECRET_KEYS) if (current[key]) current[key] = SECRET_MASK
    current.mcpServers = current.mcpServers.map((server) => ({
      ...server,
      headers: server.headers.map(mask),
      env: server.env.map(mask),
    }))
    return current
  }

  update(patch: UpdateSettingsBody): PublicSettings {
    if (patch.mcpServers) {
      patch = { ...patch, mcpServers: unmaskServers(patch.mcpServers, this.get().mcpServers) }
    }
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue
      // The mask sent back by the browser means "unchanged".
      if ((SECRET_KEYS as readonly string[]).includes(key) && value === SECRET_MASK) continue
      this.db
        .insert(settingsTable)
        .values({ key, value })
        .onConflictDoUpdate({ target: settingsTable.key, set: { value } })
        .run()
    }
    const current = this.get()
    for (const listener of this.#listeners) listener(current)
    return this.getPublic()
  }
}

const mask = (entry: McpKeyValue): McpKeyValue =>
  entry.value ? { ...entry, value: SECRET_MASK } : entry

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
