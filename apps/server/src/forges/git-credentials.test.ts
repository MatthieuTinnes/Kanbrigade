import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { exec } from '../lib/exec.js'
import { applyGitCredentials, gitCredentialConfig } from './git-credentials.js'

describe('gitCredentialConfig', () => {
  it('confie github.com à gh et l’instance GitLab des réglages à glab', () => {
    expect(gitCredentialConfig('https://git.exemple.fr/gitlab/')).toEqual([
      ['credential.https://github.com.helper', '!gh auth git-credential'],
      ['credential.https://git.exemple.fr.helper', '!glab auth git-credential'],
      ['url.https://github.com/.insteadOf', 'git@github.com:'],
      ['url.https://github.com/.insteadOf', 'ssh://git@github.com/'],
      ['url.https://git.exemple.fr/gitlab/.insteadOf', 'git@git.exemple.fr:'],
      ['url.https://git.exemple.fr/gitlab/.insteadOf', 'ssh://git@git.exemple.fr/'],
    ])
  })
})

describe('applyGitCredentials', () => {
  const saved = { ...process.env }
  let bin: string

  beforeEach(async () => {
    // Faux `gh` et `glab` : ils répondent au protocole d'aide aux identifiants de git.
    bin = await mkdtemp(join(tmpdir(), 'kb-git-credentials-'))
    for (const command of ['gh', 'glab']) {
      const script = join(bin, command)
      await writeFile(
        script,
        `#!/bin/sh\ncat >/dev/null\necho username=${command}-user\necho password=${command}-token\n`,
      )
      await chmod(script, 0o755)
    }
  })

  afterEach(async () => {
    process.env = { ...saved }
    await rm(bin, { recursive: true, force: true })
  })

  function gitEnv() {
    return {
      ...process.env,
      PATH: [bin, process.env.PATH].join(delimiter),
      GIT_TERMINAL_PROMPT: '0',
      // Isole des aides configurées sur la machine.
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    }
  }

  async function fill(url: string): Promise<string> {
    const { protocol, host, pathname } = new URL(url)
    const input = `protocol=${protocol.slice(0, -1)}\nhost=${host}\npath=${pathname.slice(1)}\n\n`
    return exec('sh', ['-c', `printf '${input}' | git credential fill`], {
      env: gitEnv(),
    })
  }

  it('fournit à git le jeton de gh ou de glab selon l’hôte', async () => {
    applyGitCredentials({ gitlabUrl: 'https://git.exemple.fr' })

    expect(await fill('https://github.com/moi/carnet.git')).toContain('password=gh-token')
    expect(await fill('https://git.exemple.fr/moi/carnet.git')).toContain('password=glab-token')
  })

  it('fait passer les URL SSH des forges en HTTPS', async () => {
    applyGitCredentials({ gitlabUrl: 'https://git.exemple.fr' })
    const url = (remote: string) =>
      exec('git', ['ls-remote', '--get-url', remote], { env: gitEnv() }).then((out) => out.trim())

    expect(await url('git@github.com:moi/carnet.git')).toBe('https://github.com/moi/carnet.git')
    expect(await url('ssh://git@git.exemple.fr/moi/carnet.git')).toBe(
      'https://git.exemple.fr/moi/carnet.git',
    )
    expect(await url('git@ailleurs.fr:moi/carnet.git')).toBe('git@ailleurs.fr:moi/carnet.git')
  })

  it('remplace ses propres entrées quand les réglages changent', () => {
    applyGitCredentials({ gitlabUrl: 'https://git.exemple.fr' })
    applyGitCredentials({ gitlabUrl: '' })

    // Entries inherited from the environment (a Kanbrigade agent running the tests) come first.
    const inherited = Number(saved.GIT_CONFIG_COUNT) || 0
    expect(process.env.GIT_CONFIG_COUNT).toBe(String(inherited + 6))
    expect(process.env[`GIT_CONFIG_KEY_${inherited + 1}`]).toBe(
      'credential.https://gitlab.com.helper',
    )
  })
})
