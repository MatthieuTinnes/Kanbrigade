import { describe, expect, it } from 'vitest'
import { slugify, ticketBranch } from './ticket.js'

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
