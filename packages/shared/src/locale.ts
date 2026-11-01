import { z } from 'zod'

/** Language of the interface and of the agents. */
export const Locale = z.enum(['fr', 'en'])
export type Locale = z.infer<typeof Locale>

export const DEFAULT_LOCALE: Locale = 'en'

/** Each language written in itself. */
export const LOCALE_LABELS: Record<Locale, string> = {
  fr: 'Français',
  en: 'English',
}
