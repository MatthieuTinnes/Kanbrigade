import type {
  AgentKind,
  AgentModel,
  AgentModels,
  PublicSettings,
  UpdateSettingsBody,
} from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { api } from '@/api/client'
import { setLocale } from '@/i18n'
import { Freshness } from '@/lib/freshness'
import { effortText, modelText } from '@/lib/labels'

export const useSettingsStore = defineStore('settings', () => {
  const settings = ref<PublicSettings>()
  /** Models offered by the installed harnesses; empty list if a harness did not answer. */
  const models = ref<AgentModels>()
  /**
   * The settings are read again after every `settings.updated` event: a read sent before a save
   * must not bring back the settings it replaced when its answer comes last.
   */
  const freshness = new Freshness()
  const setSettings = (value: PublicSettings) => (settings.value = value)
  const settingsKey = () => 'settings'

  // The language of the settings drives the interface as soon as it is loaded or saved.
  watch(
    () => settings.value?.language,
    (language) => language && setLocale(language),
    { immediate: true },
  )

  async function load() {
    await freshness.request(() => api.getSettings(), settingsKey, setSettings)
  }

  /** Settings, if they are not loaded yet. */
  async function ensure() {
    if (!settings.value) await load()
    return settings.value!
  }

  /** `force`: after an install or a login, the list may have changed. */
  async function loadModels(force = false) {
    if (models.value && !force) return
    models.value = await api.harnessModels().catch(() => ({}))
  }

  /** Model set for the harness at the application level; empty: its default. */
  function globalModel(agent: AgentKind): string {
    return settings.value?.harnessModels[agent] ?? ''
  }

  /** The harness provided its model list (otherwise: free input). */
  function hasModels(agent: AgentKind): boolean {
    return Boolean(models.value?.[agent]?.length)
  }

  /** Models of the harness, plus `current` if it is not among them (so as not to lose it). */
  function modelOptions(agent: AgentKind, current: string): AgentModel[] {
    const list = models.value?.[agent] ?? []
    if (!current || list.some((m) => m.value === current)) return list
    return [...list, { value: current, label: current }]
  }

  function modelLabel(agent: AgentKind, value: string): string {
    return models.value?.[agent]?.find((m) => m.value === value)?.label ?? value
  }

  /**
   * Model of a run, for display: empty or absent (old runs) is the harness default. Followed by
   * the effort when one was picked.
   */
  function runModelLabel(agent: AgentKind, model: string | undefined, effort?: string): string {
    const text = modelText(model, (value) => modelLabel(agent, value))
    return effort ? `${text} · ${effortText(effort)}` : text
  }

  /** Origin to put in the links opened from the phone (QR code of the APK). */
  const publicOrigin = computed(
    () => settings.value?.publicUrl.trim().replace(/\/+$/, '') || location.origin,
  )

  async function save(patch: UpdateSettingsBody) {
    await freshness.request(() => api.updateSettings(patch), settingsKey, setSettings)
  }

  return {
    settings,
    models,
    publicOrigin,
    load,
    ensure,
    save,
    loadModels,
    globalModel,
    hasModels,
    modelOptions,
    modelLabel,
    runModelLabel,
  }
})
