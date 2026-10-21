import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { query } from '@anthropic-ai/claude-agent-sdk'
import {
  DEFAULT_SETTINGS,
  SECRET_MASK,
  Settings,
  type AgentCliStatus,
  type AgentModel,
  type AgentModels,
  type PublicSettings,
  type UpdateSettingsBody,
} from '@kanbrigade/shared'
import { tryExec } from '../lib/exec.js'
import type { Db } from '../db/client.js'
import { settings as settingsTable } from '../db/schema.js'

const SECRET_KEYS = ['githubToken', 'gitlabToken', 'appriseUrls'] as const

/** Durée pendant laquelle la liste des modèles est gardée en mémoire. */
const MODELS_TTL_MS = 3600_000

export class SettingsService {
  #models?: { at: number; value: Promise<AgentModels> }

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

  /** Modèles proposés par chaque CLI, gardés en mémoire une heure s'ils ont pu être lus. */
  agentModels(): Promise<AgentModels> {
    if (this.#models && Date.now() - this.#models.at < MODELS_TTL_MS) return this.#models.value
    const value = Promise.all([claudeModels(), codexModels()]).then(([claude, codex]) => {
      if (!claude.length || !codex.length) this.#models = undefined
      return { claude, codex }
    })
    this.#models = { at: Date.now(), value }
    return value
  }
}

/** Interroge le CLI Claude Code sans envoyer de message, le temps de lire son catalogue. */
async function claudeModels(): Promise<AgentModel[]> {
  // Le prompt n'est jamais émis : la session ne démarre pas de tour.
  const idle: AsyncIterable<never> = {
    [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => {}) }),
  }
  const conversation = query({ prompt: idle, options: { settingSources: [] } })
  try {
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('timeout')), 30_000).unref(),
    )
    const models = await Promise.race([conversation.supportedModels(), timeout])
    // `default` équivaut à un réglage vide, proposé à part par l'interface.
    return models
      .filter((m) => m.value !== 'default')
      .map((m) => ({ value: m.value, label: m.displayName, description: m.description }))
  } catch {
    return []
  } finally {
    conversation.close()
  }
}

/** Catalogue de `codex debug models`, sans les modèles masqués dans le sélecteur du CLI. */
async function codexModels(): Promise<AgentModel[]> {
  const bin = process.env.CODEX_PATH ?? bundledCodexBin() ?? 'codex'
  const out = await tryExec(bin, ['debug', 'models'], { timeoutMs: 30_000 })
  if (!out) return []
  try {
    const { models } = JSON.parse(out) as {
      models: { slug: string; display_name: string; description?: string; visibility?: string }[]
    }
    return models
      .filter((m) => m.visibility !== 'hide')
      .map((m) => ({ value: m.slug, label: m.display_name, description: m.description }))
  } catch {
    return []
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
