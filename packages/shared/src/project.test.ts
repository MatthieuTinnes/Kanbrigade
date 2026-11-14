import { describe, expect, it } from 'vitest'
import { CreateProjectBody, detectForge, repoName, UpdateProjectBody } from './project.js'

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

describe('git arguments', () => {
  it('refuses a repository URL or a branch git would read as an option', () => {
    expect(CreateProjectBody.safeParse({ repoUrl: 'git@github.com:me/a.git' }).success).toBe(true)
    expect(CreateProjectBody.safeParse({ repoUrl: ' --upload-pack=touch x' }).success).toBe(false)
    expect(
      CreateProjectBody.safeParse({ repoUrl: 'https://x.dev/a', defaultBranch: '-b' }).success,
    ).toBe(false)
    expect(UpdateProjectBody.safeParse({ defaultBranch: 'main' }).success).toBe(true)
    expect(UpdateProjectBody.safeParse({ defaultBranch: '--detach' }).success).toBe(false)
  })
})
