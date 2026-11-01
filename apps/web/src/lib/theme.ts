import type { Locale } from '@kanbrigade/shared'
import { currentLocale, t } from '@/i18n'

const THEME_STORAGE_KEY = 'kanbrigade.theme'
export const DARK_QUERY = '(prefers-color-scheme: dark)'

export type ThemePreference = 'system' | 'light' | 'dark'
export type EffectiveTheme = 'light' | 'dark'

export const THEME_PREFERENCES: readonly ThemePreference[] = ['system', 'light', 'dark']

/** "System", "Light", "Dark", in the given language. */
export function themeLabel(preference: ThemePreference, locale: Locale = currentLocale()): string {
  return t(`theme.${preference}`, {}, { locale })
}

/** Colors of the browser bar (`theme-color`) according to the effective theme. */
export const THEME_COLORS: Record<EffectiveTheme, string> = {
  light: '#16181d',
  dark: '#181b21',
}

/** Any unknown or missing value falls back to "System". */
export function parsePreference(value: unknown): ThemePreference {
  return value === 'light' || value === 'dark' ? value : 'system'
}

export function resolveTheme(preference: ThemePreference, systemDark: boolean): EffectiveTheme {
  if (preference === 'system') return systemDark ? 'dark' : 'light'
  return preference
}

export function readPreference(): ThemePreference {
  try {
    return parsePreference(localStorage.getItem(THEME_STORAGE_KEY))
  } catch {
    return 'system'
  }
}

export function writePreference(preference: ThemePreference) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, preference)
  } catch {
    // Storage unavailable (private browsing): do without it.
  }
}
