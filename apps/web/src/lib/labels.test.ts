import { afterEach, describe, expect, it } from 'vitest'
import type { Locale } from '@kanbrigade/shared'
import { i18n } from '@/i18n'
import { defaultModelText, modelText } from './labels'

const catalog: Record<string, string> = { 'claude-sonnet-5-5': 'Sonnet 5.5' }
const label = (value: string) => catalog[value] ?? value

const setLocale = (locale: Locale) => (i18n.global.locale.value = locale)

afterEach(() => setLocale('fr'))

describe('modelText', () => {
  it('shows the catalog label, else the raw value', () => {
    expect(modelText('claude-sonnet-5-5', label)).toBe('Sonnet 5.5')
    expect(modelText('gpt-6', label)).toBe('gpt-6')
    expect(modelText('gpt-6')).toBe('gpt-6')
  })

  it('names the harness default when the run has no model', () => {
    setLocale('en')
    expect(modelText('', label)).toBe('harness default')
    expect(modelText(undefined, label)).toBe('harness default')
    setLocale('fr')
    expect(modelText(undefined)).toBe('défaut du harnais')
  })
})

describe('defaultModelText', () => {
  it('appends the model the default resolves to', () => {
    setLocale('en')
    expect(defaultModelText('Default', 'claude-sonnet-5-5', label)).toBe('Default · Sonnet 5.5')
    expect(defaultModelText('Default', '', label)).toBe('Default · harness')
  })
})
