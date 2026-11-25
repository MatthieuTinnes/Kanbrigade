import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ERROR_MESSAGES, type ErrorCode } from '@kanbrigade/shared'
import { errorText, issueText } from '@/lib/errors'
import { browserLocale, i18n } from './index'
import { en } from './locales/en'
import { fr } from './locales/fr'

type Messages = { [key: string]: string | Messages }

/** Every leaf key of the messages, `section.key`. */
function leaves(messages: Messages, prefix = ''): string[] {
  return Object.entries(messages).flatMap(([key, value]) =>
    typeof value === 'string' ? [`${prefix}${key}`] : leaves(value, `${prefix}${key}.`),
  )
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.(vue|ts)$/.test(name) && !name.endsWith('.test.ts') ? [path] : []
  })
}

const src = join(import.meta.dirname, '..')
const keys = new Set(leaves(fr))

describe('messages', () => {
  it('have the same keys in both languages', () => {
    expect(leaves(en)).toEqual(leaves(fr))
  })

  it('all compile', () => {
    for (const locale of ['fr', 'en'] as const) {
      for (const key of keys) {
        expect(() => i18n.global.t(key, { n: 2 }, { locale }), `${locale}: ${key}`).not.toThrow()
      }
    }
  })

  it('cover every key used in the code', () => {
    const missing: string[] = []
    const prefixes = [...keys].flatMap((key) =>
      key.split('.').map((_, i, parts) => parts.slice(0, i + 1).join('.')),
    )
    for (const file of sources(src)) {
      const text = readFileSync(file, 'utf8')
      for (const [, key] of text.matchAll(/\$?\bt\(\s*'([\w.-]+)'/g)) {
        if (!keys.has(key!)) missing.push(`${file}: ${key}`)
      }
      for (const [, key] of text.matchAll(/keypath="([\w.-]+)"/g)) {
        if (!keys.has(key!)) missing.push(`${file}: ${key}`)
      }
      // Dynamic keys: their static prefix must exist.
      for (const [, prefix] of text.matchAll(/\$?\bt\(\s*`([\w.-]+)\.\$\{/g)) {
        if (!prefixes.includes(prefix!)) missing.push(`${file}: ${prefix}.*`)
      }
    }
    expect(missing).toEqual([])
  })
})

describe('error codes', () => {
  it('take the same parameters in French as in the English reference', () => {
    const names = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
    for (const [code, english] of Object.entries(ERROR_MESSAGES)) {
      expect(names(fr.errors[code as ErrorCode]), code).toEqual(names(english))
    }
  })

  it('translate a code with its parameters, and fall back on an unknown one', () => {
    i18n.global.locale.value = 'fr'
    expect(errorText({ code: 'projectExists', params: { id: 'carnet' } })).toBe(
      'Le projet « carnet » existe déjà',
    )
    expect(errorText({ code: 'fromANewerServer' }, 'Raw text')).toBe('Raw text')
    expect(issueText({ message: 'columnUnknown', params: { id: 'qa' } })).toBe(
      'Colonne « qa » inconnue',
    )
    expect(issueText({ message: 'Too small' })).toBe('Too small')
  })
})

describe('plurals', () => {
  it('use the singular for 0 and 1 in French, only for 1 in English', () => {
    const t = i18n.global.t
    expect(t('common.tickets', 0, { locale: 'fr' })).toBe('0 ticket')
    expect(t('common.tickets', 1, { locale: 'fr' })).toBe('1 ticket')
    expect(t('common.tickets', 2, { locale: 'fr' })).toBe('2 tickets')
    expect(t('common.tickets', 0, { locale: 'en' })).toBe('0 tickets')
    expect(t('common.tickets', 1, { locale: 'en' })).toBe('1 ticket')
    expect(t('runs.queued', 0, { locale: 'en' })).toBe('none waiting for a slot')
    expect(t('runs.queued', 3, { locale: 'fr' })).toBe('3 en attente de place')
  })
})

describe('browserLocale', () => {
  it('picks French for fr*, English otherwise', () => {
    expect(browserLocale('fr-FR')).toBe('fr')
    expect(browserLocale('fr')).toBe('fr')
    expect(browserLocale('en-US')).toBe('en')
    expect(browserLocale('de')).toBe('en')
    expect(browserLocale(undefined)).toBe('en')
  })
})
