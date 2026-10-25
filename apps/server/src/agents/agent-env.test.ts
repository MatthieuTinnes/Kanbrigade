import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { agentEnv, miseShimsDir, withServerNode } from './agent-env.js'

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
