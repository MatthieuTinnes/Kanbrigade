import { describe, expect, it } from 'vitest'
import { createGithubRepository } from './repositories.js'

/** Fausse API GitHub : enregistre les créations demandées. */
function fakeGithub() {
  const calls: { path: string; body: Record<string, unknown> }[] = []
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname
    if (path === '/user') return Response.json({ login: 'moi' })
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    calls.push({ path, body })
    return Response.json(
      {
        clone_url: `https://github.com/x/${String(body.name)}.git`,
        html_url: `https://github.com/x/${String(body.name)}`,
        default_branch: 'main',
      },
      { status: 201 },
    )
  }
  return { calls, fetch: fetch as typeof globalThis.fetch }
}

describe('createGithubRepository', () => {
  it('crée un dépôt privé sur le compte du jeton', async () => {
    const github = fakeGithub()
    const repo = await createGithubRepository(
      'jeton',
      { name: 'carnet', visibility: 'private' },
      { fetch: github.fetch },
    )
    expect(github.calls).toEqual([
      { path: '/user/repos', body: { name: 'carnet', auto_init: true, private: true } },
    ])
    expect(repo).toEqual({
      repoUrl: 'https://github.com/x/carnet.git',
      defaultBranch: 'main',
      webUrl: 'https://github.com/x/carnet',
    })
  })

  it('crée le dépôt dans l’organisation avec sa visibilité', async () => {
    const github = fakeGithub()
    await createGithubRepository(
      'jeton',
      { name: 'carnet', namespace: 'brigade', visibility: 'public', description: 'Recettes' },
      { fetch: github.fetch },
    )
    expect(github.calls).toEqual([
      {
        path: '/orgs/brigade/repos',
        body: { name: 'carnet', description: 'Recettes', auto_init: true, visibility: 'public' },
      },
    ])
  })

  it('refuse un dépôt interne sur un compte personnel', async () => {
    const github = fakeGithub()
    await expect(
      createGithubRepository(
        'jeton',
        { name: 'carnet', namespace: 'Moi', visibility: 'internal' },
        { fetch: github.fetch },
      ),
    ).rejects.toThrow('organisation')
    expect(github.calls).toEqual([])
  })
})
