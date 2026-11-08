import { describe, expect, it } from 'vitest'
import { detectForge, repoName } from './project.js'

describe('repoName', () => {
  it('lit le nom depuis une URL SSH, HTTPS ou un chemin', () => {
    expect(repoName('git@github.com:moi/carnet-android.git')).toBe('carnet-android')
    expect(repoName('https://gitlab.com/moi/kanbrigade')).toBe('kanbrigade')
    expect(repoName('/srv/git/site-perso/')).toBe('site-perso')
  })
})

describe('detectForge', () => {
  it('reconnaît GitHub et GitLab', () => {
    expect(detectForge('git@github.com:moi/a.git')).toBe('github')
    expect(detectForge('https://gitlab.exemple.fr/moi/a')).toBe('gitlab')
    expect(detectForge('/srv/git/a')).toBe('other')
  })
})
