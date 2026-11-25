import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { MAX_SKILL_ARCHIVE_SIZE, type Skill } from '@kanbrigade/shared'
import { strToU8, zipSync } from 'fflate'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp, type App } from '../app.js'
import { config, type Config } from '../config.js'

const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-skill-routes-'))
const skillsDir = join(dir, 'data', 'skills')
let app: App

const skillMd = (name: string, description = `Skill ${name}`) =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\nInstructions.\n`

function multipart(name: string, data: Uint8Array) {
  const boundary = '----kanbrigade-test'
  return {
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\n` +
          'Content-Type: application/zip\r\n\r\n',
      ),
      data,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  }
}

beforeAll(async () => {
  const dataDir = join(dir, 'data')
  const appConfig: Config = {
    ...config,
    logLevel: 'silent',
    dataDir,
    dbFile: join(dataDir, 'kanbrigade.db'),
    projectsDir: join(dataDir, 'projects'),
    reposDir: join(dataDir, 'repos'),
    worktreesDir: join(dataDir, 'worktrees'),
    harnessesDir: join(dataDir, 'harnesses'),
    toolsDir: join(dataDir, 'tools'),
    skillsDir,
    migrationsDir: resolve(import.meta.dirname, '../../drizzle'),
    webDistDir: undefined,
  }
  app = await buildApp(appConfig, { runners: [] })
})

afterAll(async () => {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('skill routes', () => {
  it('create, read, edit and delete a skill', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/skills',
      payload: { content: skillMd('notes') },
    })
    expect(created.statusCode).toBe(201)
    expect(created.json()).toMatchObject({ name: 'notes', source: { type: 'editor' } })

    const invalid = await app.inject({
      method: 'PUT',
      url: '/api/skills/notes',
      payload: { content: '---\nname: notes\n---\n' },
    })
    expect(invalid.statusCode).toBe(400)
    expect(invalid.json().error).toMatch(/description/)

    const edited = await app.inject({
      method: 'PUT',
      url: '/api/skills/notes',
      payload: { content: skillMd('notes', 'Edited') },
    })
    expect(edited.json()).toMatchObject({ description: 'Edited' })

    const detail = await app.inject({ method: 'GET', url: '/api/skills/notes' })
    expect(detail.json()).toMatchObject({
      content: skillMd('notes', 'Edited'),
      files: ['SKILL.md'],
    })

    expect((await app.inject({ method: 'DELETE', url: '/api/skills/notes' })).statusCode).toBe(204)
    expect(existsSync(join(skillsDir, 'notes'))).toBe(false)
    const missing = await app.inject({ method: 'GET', url: '/api/skills/notes' })
    expect(missing.statusCode).toBe(404)
    expect(missing.json()).toMatchObject({ code: 'skillNotFound', params: { name: 'notes' } })
  })

  it('imports a zip, refuses traversal and oversized archives', async () => {
    const ok = await app.inject({
      method: 'POST',
      url: '/api/skills/zip',
      ...multipart('skills.zip', zipSync({ 'zip-skill/SKILL.md': strToU8(skillMd('zip-skill')) })),
    })
    expect(ok.statusCode).toBe(201)
    expect(ok.json().map((s: Skill) => s.name)).toEqual(['zip-skill'])

    const traversal = await app.inject({
      method: 'POST',
      url: '/api/skills/zip',
      ...multipart('evil.zip', zipSync({ '../SKILL.md': strToU8(skillMd('evil')) })),
    })
    expect(traversal.statusCode).toBe(400)
    expect(traversal.json().code).toBe('archiveForbiddenPath')

    const large = await app.inject({
      method: 'POST',
      url: '/api/skills/zip',
      ...multipart('big.zip', new Uint8Array(MAX_SKILL_ARCHIVE_SIZE + 1)),
    })
    expect(large.statusCode).toBe(413)
  })

  it('scans, imports and updates a git skill, even one named like a route', async () => {
    const repo = join(dir, 'repo')
    mkdirSync(join(repo, 'git'), { recursive: true })
    writeFileSync(join(repo, 'git', 'SKILL.md'), skillMd('git'))
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo })
    execFileSync('git', ['add', '-A'], { cwd: repo })
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'i'], {
      cwd: repo,
    })
    const url = `file://${repo}`

    const scan = await app.inject({ method: 'POST', url: '/api/skills/git/scan', payload: { url } })
    expect(scan.json().skills).toEqual([
      { path: 'git', name: 'git', description: 'Skill git', exists: false },
    ])
    const imported = await app.inject({
      method: 'POST',
      url: '/api/skills/git',
      payload: { url, paths: ['git'] },
    })
    expect(imported.statusCode).toBe(201)
    const updated = await app.inject({ method: 'POST', url: '/api/skills/git/update' })
    expect(updated.statusCode).toBe(200)
    expect(updated.json()).toMatchObject({ name: 'git', source: { type: 'git', path: 'git' } })

    const list = await app.inject({ method: 'GET', url: '/api/skills' })
    expect(list.json().map((s: Skill) => s.name)).toEqual(['git', 'zip-skill'])
  })
})
