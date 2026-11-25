import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { DEFAULT_PROJECT_PREVIEW, type ProjectPreview } from '@kanbrigade/shared'
import { afterAll, describe, expect, it } from 'vitest'
import { planPreview } from './presets.js'

const root = mkdtempSync(join(tmpdir(), 'kanbrigade-presets-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

let count = 0
/** Worktree with these files, and an empty PATH unless one is given. */
function worktree(files: Record<string, string>): string {
  const dir = join(root, `repo-${count++}`)
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), content)
  }
  mkdirSync(dir, { recursive: true })
  return dir
}

const plan = (dir: string, settings: Partial<ProjectPreview> = {}, PATH = '') =>
  planPreview({ ...DEFAULT_PROJECT_PREVIEW, ...settings }, dir, join(root, 'state'), { PATH })

describe('planPreview', () => {
  it('serves a plain HTML site itself', async () => {
    const result = await plan(worktree({ 'index.html': '<h1>Flappy</h1>' }))
    expect(result).toMatchObject({ type: 'static', command: undefined, install: undefined })
  })

  it('runs the dev script with the lockfile’s package manager', async () => {
    const dir = worktree({
      'package.json': JSON.stringify({ scripts: { dev: 'vite', start: 'node server.js' } }),
      'pnpm-lock.yaml': '',
    })
    const bin = join(root, 'bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, 'corepack'), '#!/bin/sh\n')
    chmodSync(join(bin, 'corepack'), 0o755)

    expect(await plan(dir, {}, bin)).toMatchObject({
      type: 'node',
      install: 'corepack pnpm install',
      command: 'corepack pnpm run dev',
    })
    expect(await plan(dir)).toMatchObject({ install: 'npx --yes pnpm install' })
  })

  it('only keeps a mise shim when mise has a version of the tool for the app', async () => {
    const dir = worktree({
      'package.json': JSON.stringify({
        scripts: { dev: 'vite' },
        packageManager: 'pnpm@10.19.0+sha512.abc',
      }),
    })
    const miseData = join(root, 'mise-data')
    const shims = join(miseData, 'shims')
    const bin = join(root, 'mise-bin')
    mkdirSync(shims, { recursive: true })
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(shims, 'pnpm'), '#!/bin/sh\nexit 1\n')
    chmodSync(join(shims, 'pnpm'), 0o755)
    // `mise which pnpm` finds a version when `$FAKE_MISE_WHICH` is set.
    writeFileSync(join(bin, 'mise'), '#!/bin/sh\n[ -n "$FAKE_MISE_WHICH" ]\n')
    chmodSync(join(bin, 'mise'), 0o755)
    const PATH = [shims, bin].join(delimiter)

    const previous = process.env.MISE_DATA_DIR
    process.env.MISE_DATA_DIR = miseData
    try {
      const run = (env: Record<string, string>) =>
        planPreview(DEFAULT_PROJECT_PREVIEW, dir, join(root, 'state'), env)
      expect(await run({ PATH })).toMatchObject({ install: 'npx --yes pnpm@10.19.0 install' })
      expect(await run({ PATH, FAKE_MISE_WHICH: '1' })).toMatchObject({ install: 'pnpm install' })
    } finally {
      if (previous === undefined) delete process.env.MISE_DATA_DIR
      else process.env.MISE_DATA_DIR = previous
    }
  })

  it('falls back on npm and the start script, and keeps the project’s commands', async () => {
    const dir = worktree({ 'package.json': JSON.stringify({ scripts: { start: 'node app.js' } }) })
    expect(await plan(dir)).toMatchObject({ install: 'npm install', command: 'npm run start' })
    expect(
      await plan(dir, { install: 'npm ci', command: 'node app.js --port $PORT', port: 8080 }),
    ).toMatchObject({ install: 'npm ci', command: 'node app.js --port $PORT', port: 8080 })
  })

  it('needs a command when package.json has no script to run', async () => {
    await expect(plan(worktree({ 'package.json': '{}' }))).rejects.toThrow(
      'No dev, start or serve script',
    )
  })

  it('runs Django in a virtualenv outside the worktree', async () => {
    const result = await plan(worktree({ 'manage.py': '', 'requirements.txt': 'Django>=5\n' }))
    expect(result.type).toBe('python')
    expect(result.command).toBe('python manage.py runserver 127.0.0.1:$PORT')
    expect(result.install).toContain('pip install -r requirements.txt')
    expect(result.env.VIRTUAL_ENV).toBe(join(root, 'state', 'venv'))
    expect(result.path).toEqual([join(root, 'state', 'venv', 'bin')])
  })

  it('recognizes Flask, and the PHP public folder', async () => {
    const flask = await plan(worktree({ 'app.py': '', 'requirements.txt': 'flask==3.1\n' }))
    expect(flask.command).toBe('flask --app app run --port $PORT')
    const php = await plan(worktree({ 'composer.json': '{}', 'public/index.php': '' }))
    expect(php).toMatchObject({
      type: 'php',
      install: 'composer install',
      command: 'php -S 127.0.0.1:$PORT -t public',
    })
  })

  it('looks for the app in its folder, never outside the worktree', async () => {
    const dir = worktree({ 'web/index.html': '' })
    expect(await plan(dir, { root: 'web' })).toMatchObject({
      type: 'static',
      dir: join(dir, 'web'),
    })
    await expect(plan(dir)).rejects.toThrow('Unrecognized app type')
    await expect(plan(dir, { root: '../..' })).rejects.toThrow('inside the repository')
  })

  it('needs a command for the command type', async () => {
    await expect(plan(worktree({}), { type: 'command' })).rejects.toThrow('Start command')
  })
})
