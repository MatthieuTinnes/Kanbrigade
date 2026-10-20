import { describe, expect, it } from 'vitest'
import { prNumber, slugify, ticketBranch, ticketCheckboxes } from './ticket.js'

describe('slugify', () => {
  it('retire les accents et la ponctuation', () => {
    expect(slugify('Écran de connexion : gérer l’erreur !')).toBe(
      'ecran-de-connexion-gerer-l-erreur',
    )
  })
})

describe('ticketBranch', () => {
  it('suit le format ticket/<id>-<slug>', () => {
    expect(ticketBranch({ id: 42, slug: 'login' })).toBe('ticket/42-login')
  })
})

describe('ticketCheckboxes', () => {
  it('lit les cases cochées et non cochées', () => {
    expect(ticketCheckboxes('# Critères\n- [x] Un\n- [ ] Deux\n* [X] Trois')).toEqual([
      { text: 'Un', checked: true },
      { text: 'Deux', checked: false },
      { text: 'Trois', checked: true },
    ])
  })
})

describe('prNumber', () => {
  it('lit les PR GitHub et les MR GitLab', () => {
    expect(prNumber('https://github.com/a/b/pull/87')).toBe(87)
    expect(prNumber('https://gitlab.com/a/b/-/merge_requests/12')).toBe(12)
    expect(prNumber(undefined)).toBeUndefined()
  })
})
