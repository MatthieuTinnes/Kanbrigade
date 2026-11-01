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
import { modelText } from '@/lib/labels'

export const useSettingsStore = defineStore('settings', () => {
  const settings = ref<PublicSettings>()
  /** Modèles proposés par les harnais installés ; liste vide si un harnais n'a pas répondu. */
  const models = ref<AgentModels>()

  // The language of the settings drives the interface as soon as it is loaded or saved.
  watch(
    () => settings.value?.language,
    (language) => language && setLocale(language),
    { immediate: true },
  )

  async function load() {
    settings.value = await api.getSettings()
  }

  /** Réglages, s'ils ne sont pas encore chargés. */
  async function ensure() {
    settings.value ??= await api.getSettings()
    return settings.value
  }

  /** `force` : après une installation ou une connexion, la liste peut avoir changé. */
  async function loadModels(force = false) {
    if (models.value && !force) return
    models.value = await api.harnessModels().catch(() => ({}))
  }

  /** Modèle réglé pour le harnais au niveau de l'application ; vide : son défaut. */
  function globalModel(agent: AgentKind): string {
    return settings.value?.harnessModels[agent] ?? ''
  }

  /** Le harnais a fourni sa liste de modèles (sinon : saisie libre). */
  function hasModels(agent: AgentKind): boolean {
    return Boolean(models.value?.[agent]?.length)
  }

  /** Modèles du harnais, plus `current` s'il n'en fait pas partie (pour ne pas le perdre). */
  function modelOptions(agent: AgentKind, current: string): AgentModel[] {
    const list = models.value?.[agent] ?? []
    if (!current || list.some((m) => m.value === current)) return list
    return [...list, { value: current, label: current }]
  }

  function modelLabel(agent: AgentKind, value: string): string {
    return models.value?.[agent]?.find((m) => m.value === value)?.label ?? value
  }

  /** Model of a run, for display: empty or absent (old runs) is the harness default. */
  function runModelLabel(agent: AgentKind, model: string | undefined): string {
    return modelText(model, (value) => modelLabel(agent, value))
  }

  /** Origine à mettre dans les liens ouverts depuis le téléphone (QR code de l'APK). */
  const publicOrigin = computed(
    () => settings.value?.publicUrl.trim().replace(/\/+$/, '') || location.origin,
  )

  async function save(patch: UpdateSettingsBody) {
    settings.value = await api.updateSettings(patch)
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
