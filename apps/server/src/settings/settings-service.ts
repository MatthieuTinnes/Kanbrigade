import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_SETTINGS,
  SECRET_MASK,
  Settings,
  type AgentCliStatus,
  type PublicSettings,
  type UpdateSettingsBody,
} from '@kanbrigade/shared'
import { tryExec } from '../lib/exec.js'
import type { Db } from '../db/client.js'
import { settings as settingsTable } from '../db/schema.js'

const SECRET_KEYS = ['githubToken', 'gitlabToken', 'appriseUrls'] as const

export class SettingsService {
  constructor(private readonly db: Db) {}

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
    return this.getPublic()
  }

  async agentStatus(): Promise<AgentCliStatus[]> {
    const version = async (bin: string) =>
      (await tryExec(bin, ['--version'], { timeoutMs: 10_000 }))?.trim().split('\n')[0]
    const claude = await version('claude')
    const codex = (await version('codex')) ?? (await version(bundledCodexBin() ?? 'codex'))
    return [
      { agent: 'claude', available: claude !== undefined, version: claude },
      { agent: 'codex', available: codex !== undefined, version: codex },
    ]
  }
}

/** Le SDK Codex embarque le CLI `codex` : on s'en sert si aucun n'est installé. */
export function bundledCodexBin(): string | undefined {
  try {
    const sdk = fileURLToPath(import.meta.resolve('@openai/codex-sdk'))
    return createRequire(sdk).resolve('@openai/codex/bin/codex.js')
  } catch {
    return undefined
  }
}
