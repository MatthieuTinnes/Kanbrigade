import { describe, expect, it } from 'vitest'
import { DEFAULT_GIT_SETTINGS, DEFAULT_PROJECT_GIT, resolveGitSettings } from './git.js'

describe('resolveGitSettings', () => {
  it('reprend les réglages de l’application pour les champs vides du projet', () => {
    const app = { ...DEFAULT_GIT_SETTINGS, userName: 'Matthieu', userEmail: 'm@exemple.fr' }
    expect(resolveGitSettings(app, DEFAULT_PROJECT_GIT)).toEqual(app)
    expect(
      resolveGitSettings(app, {
        ...DEFAULT_PROJECT_GIT,
        userEmail: 'pro@exemple.fr',
        language: 'français',
      }),
    ).toEqual({
      userName: 'Matthieu',
      userEmail: 'pro@exemple.fr',
      commitFormat: 'conventional',
      language: 'français',
    })
  })

  it('revient à l’anglais si aucune langue n’est réglée', () => {
    const app = { ...DEFAULT_GIT_SETTINGS, language: '' }
    expect(resolveGitSettings(app, DEFAULT_PROJECT_GIT).language).toBe('anglais')
  })
})
