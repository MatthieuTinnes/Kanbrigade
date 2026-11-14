import { zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { apkCandidates, extractApk } from './apk.js'
import { parseRepoUrl, resolveRepoTarget } from './forge-client.js'

describe('parseRepoUrl', () => {
  it.each([
    ['git@github.com:moi/carnet.git', 'github.com', 'moi/carnet'],
    ['https://github.com/moi/carnet', 'github.com', 'moi/carnet'],
    ['https://github.com/moi/carnet.git/', 'github.com', 'moi/carnet'],
    [
      'ssh://git@gitlab.exemple.fr:2222/groupe/sous/projet.git',
      'gitlab.exemple.fr',
      'groupe/sous/projet',
    ],
    ['https://jeton@Forge.Maison.lan/equipe/app', 'forge.maison.lan', 'equipe/app'],
  ])('%s', (url, host, path) => {
    expect(parseRepoUrl(url)).toEqual({ host, path })
  })

  it('ignore un chemin local', () => {
    expect(parseRepoUrl('/srv/depots/carnet')).toBeUndefined()
  })
})

describe('resolveRepoTarget', () => {
  it('reconnaît une instance GitLab auto-hébergée grâce aux réglages', () => {
    const project = { repoUrl: 'git@forge.maison.lan:equipe/app.git', forge: 'other' as const }
    expect(resolveRepoTarget(project)).toBeUndefined()
    expect(resolveRepoTarget(project, { gitlabUrl: 'https://forge.maison.lan' })).toEqual({
      forge: 'gitlab',
      host: 'forge.maison.lan',
      path: 'equipe/app',
    })
  })

  it('ou grâce à l’URL de la merge request', () => {
    const project = { repoUrl: 'https://forge.maison.lan/equipe/app', forge: 'other' as const }
    const prUrl = 'https://forge.maison.lan/equipe/app/-/merge_requests/12'
    expect(resolveRepoTarget(project, { prUrl })?.forge).toBe('gitlab')
  })
})

describe('APK', () => {
  it('ne télécharge que les artefacts qui peuvent contenir un APK', () => {
    const names = apkCandidates([
      { id: '1', name: 'test-results' },
      { id: '2', name: 'app-debug' },
      { id: '3', name: 'apk' },
      { id: '4', name: 'lint-report' },
      { id: '5', name: 'apk-énorme', size: 2 * 1024 ** 3 },
    ]).map((a) => a.name)
    expect(names).toEqual(['apk', 'app-debug'])
  })

  it('extrait l’APK de l’archive, en préférant le build debug', async () => {
    const zip = zipSync({
      'outputs/apk/release/app-release-unsigned.apk': new Uint8Array([1]),
      'outputs/apk/debug/app-debug.apk': new Uint8Array([2, 2]),
      'outputs/mapping.txt': new Uint8Array([3]),
    })
    const apk = await extractApk(zip)
    expect(apk?.fileName).toBe('app-debug.apk')
    expect([...apk!.data]).toEqual([2, 2])
    expect(await extractApk(zipSync({ 'rapport.html': new Uint8Array([1]) }))).toBeUndefined()
  })

  it('inflates a large APK off the main thread', async () => {
    const big = new Uint8Array(2 * 1024 * 1024).fill(7)
    const apk = await extractApk(zipSync({ 'app-debug.apk': big }))
    expect(apk?.data).toHaveLength(big.length)
    expect(apk?.data.every((byte) => byte === 7)).toBe(true)
  })
})
