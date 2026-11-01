import { describe, expect, it } from 'vitest'
import { parsePreference, resolveTheme, themeLabel } from './theme'

describe('parsePreference', () => {
  it('garde les valeurs connues', () => {
    expect(parsePreference('light')).toBe('light')
    expect(parsePreference('dark')).toBe('dark')
    expect(parsePreference('system')).toBe('system')
  })

  it('retombe sur « système » si absente ou invalide', () => {
    expect(parsePreference(null)).toBe('system')
    expect(parsePreference('')).toBe('system')
    expect(parsePreference('sepia')).toBe('system')
  })
})

describe('resolveTheme', () => {
  it('suit le système', () => {
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
  })

  it('ignore le système pour un choix explicite', () => {
    expect(resolveTheme('light', true)).toBe('light')
    expect(resolveTheme('dark', false)).toBe('dark')
  })
})

describe('themeLabel', () => {
  it('suit la langue', () => {
    expect(themeLabel('system', 'fr')).toBe('Système')
    expect(themeLabel('dark', 'fr')).toBe('Sombre')
    expect(themeLabel('system', 'en')).toBe('System')
    expect(themeLabel('light', 'en')).toBe('Light')
  })
})
