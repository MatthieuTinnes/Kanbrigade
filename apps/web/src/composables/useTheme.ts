import { computed, ref, watch } from 'vue'
import {
  DARK_QUERY,
  THEME_COLORS,
  readPreference,
  resolveTheme,
  writePreference,
  type ThemePreference,
} from '@/lib/theme'

const query = window.matchMedia(DARK_QUERY)
const preference = ref<ThemePreference>(readPreference())
const systemDark = ref(query.matches)
const effective = computed(() => resolveTheme(preference.value, systemDark.value))
let installed = false

function apply() {
  document.documentElement.dataset.theme = effective.value
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', THEME_COLORS[effective.value])
}

/** Light / dark / system theme, remembered in this browser. Listeners installed only once. */
export function useTheme() {
  if (!installed) {
    installed = true
    query.addEventListener('change', (event) => (systemDark.value = event.matches))
    watch(preference, writePreference)
    watch(effective, apply, { immediate: true })
  }
  return { preference, effective }
}
