import {
  DEFAULT_SETTINGS,
  SECRET_MASK,
  Settings,
  type PublicSettings,
  type UpdateSettingsBody,
} from '@kanbrigade/shared'
import type { Db } from '../db/client.js'
import { settings as settingsTable } from '../db/schema.js'

const SECRET_KEYS = ['githubToken', 'gitlabToken', 'appriseUrls'] as const

/** Réglages d'avant les harnais installés à la demande, repris dans `harnessModels`. */
const LEGACY_MODEL_KEYS = { claudeModel: 'claude', codexModel: 'codex' } as const

export class SettingsService {
  readonly #listeners: ((settings: Settings) => void)[] = []

  constructor(private readonly db: Db) {}

  /** Appelé après chaque modification des réglages. */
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

  /** Réglages pour le navigateur : les secrets enregistrés sont masqués. */
  getPublic(): PublicSettings {
    const current = this.get()
    for (const key of SECRET_KEYS) if (current[key]) current[key] = SECRET_MASK
    return current
  }

  update(patch: UpdateSettingsBody): PublicSettings {
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue
      // Le masque renvoyé par le navigateur signifie « inchangé ».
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
