import { describe, expect, it } from 'vitest'
import {
  DEFAULT_GIT_SETTINGS,
  DEFAULT_PROJECT_GIT,
  isRemoteRepoUrl,
  resolveGitSettings,
} from './git.js'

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

describe('isRemoteRepoUrl', () => {
  it('accepts the remote repositories', () => {
    for (const url of [
      'https://github.com/me/app.git',
      'HTTP://forge.lan/me/app',
      'ssh://git@forge.lan:2222/me/app.git',
      'git://forge.lan/app',
      'git@github.com:me/app.git',
      'forge.lan:me/app',
    ]) {
      expect(isRemoteRepoUrl(url), url).toBe(true)
    }
  })

  it('refuses the paths of the server and the other transports', () => {
    for (const url of [
      '/data/repos/bob/app',
      './app',
      '../app',
      'app',
      'file:///data/repos/bob/app',
      'ext::sh -c touch% /tmp/x',
      'fd::17',
    ]) {
      expect(isRemoteRepoUrl(url), url).toBe(false)
    }
  })
})
