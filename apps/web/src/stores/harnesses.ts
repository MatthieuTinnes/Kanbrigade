import { HarnessId, type Harness, type HarnessCheck } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'
import { Freshness } from '@/lib/freshness'

const harnessKey = (harness: Harness) => harness.id

/** Coding harnesses of the server: install, login and models. */
export const useHarnessesStore = defineStore('harnesses', () => {
  const harnesses = ref<Partial<Record<HarnessId, Harness>>>({})
  const checks = ref<Partial<Record<HarnessId, HarnessCheck>>>({})
  const loaded = ref(false)
  /** A response computed before a `harness.updated` event must not bring back the older state. */
  const freshness = new Freshness()

  /** In catalog order. */
  const list = computed(() =>
    HarnessId.options.map((id) => harnesses.value[id]).filter((h): h is Harness => Boolean(h)),
  )
  const ready = computed(() => list.value.filter((h) => h.status === 'ready').map((h) => h.id))

  /** Harnesses offered in a picker: the installed ones, plus `current` if it no longer is. */
  function options(current?: HarnessId): HarnessId[] {
    return HarnessId.options.filter((id) => ready.value.includes(id) || id === current)
  }

  async function load() {
    const mark = freshness.mark()
    for (const harness of await api.listHarnesses()) {
      if (freshness.accept(harness.id, mark)) set(harness)
    }
    loaded.value = true
  }

  async function ensure() {
    if (!loaded.value) await load()
  }

  function upsert(harness: Harness) {
    freshness.touch(harness.id)
    set(harness)
  }

  function set(harness: Harness) {
    const previous = harnesses.value[harness.id]
    harnesses.value[harness.id] = harness
    // New version installed: login and models to check again.
    if (previous?.version !== harness.version) delete checks.value[harness.id]
  }

  async function install(id: HarnessId) {
    await freshness.request(() => api.installHarness(id), harnessKey, set)
  }

  async function uninstall(id: HarnessId) {
    await freshness.request(() => api.uninstallHarness(id), harnessKey, set)
  }

  async function check(id: HarnessId, force = false): Promise<HarnessCheck> {
    const result = await api.checkHarness(id, force)
    checks.value[id] = result
    return result
  }

  return {
    harnesses,
    checks,
    loaded,
    list,
    ready,
    options,
    load,
    ensure,
    upsert,
    install,
    uninstall,
    check,
  }
})
