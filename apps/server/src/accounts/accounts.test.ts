import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { DEFAULT_USER_ID } from '@kanbrigade/shared'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { forgetCliTokens, githubCredentials } from '../forges/credentials.js'
import { Accounts } from './accounts.js'

const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-accounts-'))
const gitlab: Record<string, string> = { [DEFAULT_USER_ID]: '', bob: 'https://git.bob.test' }
const accounts = new Accounts({ dataDir: dir }, { forUser: (id) => ({ gitlabUrl: gitlab[id]! }) })
const saved = { ...process.env }

beforeAll(() => {
  // A `gh` that answers with the token of the HOME it runs in.
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\ncat "$HOME/gh-token" 2>/dev/null || exit 1\n')
  chmodSync(join(bin, 'gh'), 0o755)
  process.env.PATH = [bin, process.env.PATH].join(delimiter)
})

afterEach(() => {
  process.env = { ...saved, PATH: process.env.PATH }
  forgetCliTokens()
})

afterAll(() => {
  process.env = saved
  rmSync(dir, { recursive: true, force: true })
})

/** git configuration keys the variables set (`GIT_CONFIG_KEY_<n>`). */
const gitConfig = (env: Record<string, string>) =>
  Object.entries(env)
    .filter(([key]) => key.startsWith('GIT_CONFIG_KEY_'))
    .map(([, value]) => value)

describe('Accounts', () => {
  it('leaves the default user the server’s HOME, with its GitLab’s credential helper', () => {
    const env = accounts.env(DEFAULT_USER_ID)
    expect(env.HOME).toBeUndefined()
    expect(accounts.home(DEFAULT_USER_ID)).toBe(homedir())
    expect(gitConfig(env)).toContain('credential.https://gitlab.com.helper')
  })

  it('gives another user their own HOME, XDG folders and GitLab', () => {
    const env = accounts.env('bob')
    const home = join(dir, 'users', 'bob', 'home')
    expect(env).toMatchObject({
      HOME: home,
      XDG_CONFIG_HOME: join(home, '.config'),
      XDG_DATA_HOME: join(home, '.local', 'share'),
      GRADLE_USER_HOME: process.env.GRADLE_USER_HOME ?? join(homedir(), '.gradle'),
    })
    expect(existsSync(home)).toBe(true)
    expect(gitConfig(env)).toContain('credential.https://git.bob.test.helper')
    expect(gitConfig(env)).toContain('url.https://git.bob.test/.insteadOf')
  })

  it('keeps the server’s accounts away from the other users', () => {
    process.env.GITHUB_TOKEN = 'ghp_server'
    process.env.ANTHROPIC_API_KEY = 'sk-server'
    process.env.CLAUDE_CONFIG_DIR = '/srv/claude'
    const env = accounts.env('bob')
    expect(env).toMatchObject({
      GITHUB_TOKEN: '',
      ANTHROPIC_API_KEY: '',
      CLAUDE_CONFIG_DIR: join(dir, 'users', 'bob', 'home', '.claude'),
    })
    expect(accounts.env(DEFAULT_USER_ID).GITHUB_TOKEN).toBeUndefined()
  })
})

describe('forge credentials', () => {
  it('reads the token of the user’s own gh login', async () => {
    writeFileSync(join(accounts.home('bob'), 'gh-token'), 'ghp_bob\n')
    expect(await githubCredentials({ githubToken: '' }, accounts.cli('bob'))).toEqual({
      token: 'ghp_bob',
      source: 'cli',
    })
    const other = new Accounts(
      { dataDir: join(dir, 'other') },
      { forUser: () => ({ gitlabUrl: '' }) },
    )
    expect(await githubCredentials({ githubToken: '' }, other.cli('carol'))).toBeUndefined()
  })

  it('only falls back on the server’s token for the default user', async () => {
    process.env.GITHUB_TOKEN = 'ghp_server'
    const none = new Accounts(
      { dataDir: join(dir, 'none') },
      { forUser: () => ({ gitlabUrl: '' }) },
    )
    expect(await githubCredentials({ githubToken: '' }, none.cli(DEFAULT_USER_ID))).toEqual({
      token: 'ghp_server',
      source: 'env',
    })
    expect(await githubCredentials({ githubToken: '' }, none.cli('carol'))).toBeUndefined()
    expect(await githubCredentials({ githubToken: 'ghp_own' }, none.cli('carol'))).toEqual({
      token: 'ghp_own',
      source: 'settings',
    })
  })
})
