import { Locale } from '@kanbrigade/shared'
import { createI18n } from 'vue-i18n'
import { en } from './locales/en'
import { fr } from './locales/fr'

export const LOCALE_STORAGE_KEY = 'kanbrigade.locale'

/** Locale of the `Intl` formats. */
export const INTL_LOCALES: Record<Locale, string> = { fr: 'fr-FR', en: 'en-US' }

/** `fr*` → French, anything else → English. */
export function browserLocale(language: string | undefined): Locale {
  return language?.toLowerCase().startsWith('fr') ? 'fr' : 'en'
}

/** Before the settings are loaded: the last known language, else the browser's. */
export function fallbackLocale(): Locale {
  try {
    const stored = Locale.safeParse(localStorage.getItem(LOCALE_STORAGE_KEY))
    if (stored.success) return stored.data
  } catch {
    // Storage unavailable (private browsing): fall back to the browser.
  }
  return browserLocale(typeof navigator === 'undefined' ? undefined : navigator.language)
}

/** French uses the singular for 0 and 1; `'{n} ticket | {n} tickets'`. */
function frenchPlural(choice: number, choicesLength: number): number {
  const index = Math.abs(choice) < 2 ? 0 : 1
  return choicesLength === 3 ? (choice === 0 ? 0 : index + 1) : index
}

/** English: `'{n} ticket | {n} tickets'`, or `'no ticket | {n} ticket | {n} tickets'`. */
function englishPlural(choice: number, choicesLength: number): number {
  const index = Math.abs(choice) === 1 ? 0 : 1
  return choicesLength === 3 ? (choice === 0 ? 0 : index + 1) : index
}

export const i18n = createI18n({
  legacy: false,
  locale: typeof window === 'undefined' ? 'fr' : fallbackLocale(),
  fallbackLocale: 'en',
  messages: { fr, en },
  pluralRules: { fr: frenchPlural, en: englishPlural },
  missingWarn: false,
  fallbackWarn: false,
})

/** Global translation, for code outside components (stores, helpers). */
export const t = i18n.global.t

/** Active locale; reactive, so that formats computed in a render follow its changes. */
export function currentLocale(): Locale {
  return i18n.global.locale.value
}

export function setLocale(locale: Locale) {
  i18n.global.locale.value = locale
  document.documentElement.lang = locale
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale)
  } catch {
    // Storage unavailable: the language is still applied for this visit.
  }
}
