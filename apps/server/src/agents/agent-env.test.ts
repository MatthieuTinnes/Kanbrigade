import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { agentEnv, inheritedEnv, miseShimsDir, withServerNode } from './agent-env.js'

const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-env-'))

afterAll(() => rmSync(dir, { recursive: true, force: true }))

function script(name: string, content: string): string {
  const file = join(dir, name)
  writeFileSync(file, content)
  chmodSync(file, 0o755)
  return file
}

describe('withServerNode', () => {
  it('lance un script node avec le node du serveur', () => {
    const file = script('harnais', '#!/usr/bin/env node\nconsole.log(1)\n')
    expect(withServerNode([file, '--acp'])).toEqual([process.execPath, file, '--acp'])
  })

  it('laisse les autres commandes telles quelles', () => {
    const file = script('outil', '#!/bin/sh\necho 1\n')
    expect(withServerNode([file, 'x'])).toEqual([file, 'x'])
    expect(withServerNode(['claude', 'x'])).toEqual(['claude', 'x'])
  })
})

describe('agentEnv', () => {
  it('place les shims de mise devant le PATH du serveur pour un projet qui utilise mise', () => {
    const [first, ...rest] = agentEnv({ mise: true }).PATH!.split(delimiter)
    expect(first).toBe(miseShimsDir())
    expect(rest.join(delimiter)).toBe(process.env.PATH)
  })

  it('garde le PATH du serveur sinon', () => {
    expect(agentEnv().PATH).toBe(process.env.PATH)
    expect(agentEnv()).not.toHaveProperty('ANDROID_HOME')
  })

  it('donne le SDK Android et son JDK, derrière les shims de mise', () => {
    const env = agentEnv({ mise: true, android: { home: '/sdk', javaHome: '/jdk' } })
    expect(env).toMatchObject({ ANDROID_HOME: '/sdk', ANDROID_SDK_ROOT: '/sdk', JAVA_HOME: '/jdk' })
    expect(env.PATH!.split(delimiter).slice(0, 4)).toEqual([
      miseShimsDir(),
      '/sdk/cmdline-tools/latest/bin',
      '/sdk/platform-tools',
      '/jdk/bin',
    ])
    expect(env.GRADLE_OPTS).toContain('-Dorg.gradle.daemon.idletimeout=')
  })

  it('gives mise the package manager’s version, for a project that uses mise', () => {
    const packageManager = { name: 'pnpm', version: '10.19.0' }
    expect(agentEnv({ mise: true, packageManager })).toMatchObject({
      MISE_PNPM_VERSION: '10.19.0',
    })
    expect(agentEnv({ packageManager })).not.toHaveProperty('MISE_PNPM_VERSION')
  })

  it('fixe l’auteur et le committer des commits quand l’identité est réglée', () => {
    const env = agentEnv({ git: { userName: 'Brigade', userEmail: 'bot@exemple.fr' } })
    expect(env).toMatchObject({
      GIT_AUTHOR_NAME: 'Brigade',
      GIT_COMMITTER_NAME: 'Brigade',
      GIT_AUTHOR_EMAIL: 'bot@exemple.fr',
      GIT_COMMITTER_EMAIL: 'bot@exemple.fr',
    })
    const nameOnly = agentEnv({ git: { userName: 'Brigade', userEmail: '' } })
    expect(nameOnly).not.toHaveProperty('GIT_AUTHOR_EMAIL')
    expect(agentEnv()).not.toHaveProperty('GIT_AUTHOR_NAME')
  })
})

describe('inheritedEnv', () => {
  const server = {
    PATH: '/usr/bin',
    HOME: '/data/home',
    LC_ALL: 'C.UTF-8',
    ANTHROPIC_API_KEY: 'sk-ant',
    GH_TOKEN: 'gho',
    GIT_CONFIG_COUNT: '2',
    NODE_ENV: 'production',
    PORT: '3000',
    DATA_DIR: '/data',
    SMTP_PASSWORD: 'secret',
    AWS_REGION: 'eu-west-3',
    SENTRY_DSN: 'https://x',
  }

  it('keeps what the agents need and leaves the rest of the server out', () => {
    expect(inheritedEnv(server, '')).toEqual({
      PATH: '/usr/bin',
      HOME: '/data/home',
      LC_ALL: 'C.UTF-8',
      ANTHROPIC_API_KEY: 'sk-ant',
      GH_TOKEN: 'gho',
      GIT_CONFIG_COUNT: '2',
    })
  })

  it('adds the names and prefixes of AGENT_ENV', () => {
    expect(inheritedEnv(server, 'AWS_*, SENTRY_DSN')).toMatchObject({
      AWS_REGION: 'eu-west-3',
      SENTRY_DSN: 'https://x',
    })
    expect(inheritedEnv(server, 'AWS_*')).not.toHaveProperty('SMTP_PASSWORD')
  })
})
