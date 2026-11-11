import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { DEFAULT_SETTINGS, DEFAULT_USER_ID, type ServerEvent } from '@kanbrigade/shared'
import { strToU8, zipSync, type Zippable } from 'fflate'
import { beforeEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../db/client.js'
import { EventBus } from '../events/event-bus.js'
import { archiveEntryPath, parseSkillFile } from './skill-files.js'
import { SkillService } from './skill-service.js'

const skillMd = (name: string, description = `Skill ${name}`, body = 'Instructions.') =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`

let dir: string
let skillsDir: string
let repo: string
let url: string
let service: SkillService
let events: ServerEvent[]

function write(root: string, path: string, content: string) {
  const full = join(root, path)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, content)
}

function commit(message: string) {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  git('add', '-A')
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', message)
  return git('rev-parse', 'HEAD').toString().trim()
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kanbrigade-skills-'))
  skillsDir = join(dir, 'skills')
  repo = join(dir, 'repo')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  write(repo, 'README.md', '# Skills')
  write(repo, 'skills/pdf/SKILL.md', skillMd('pdf', 'Read and fill PDF forms'))
  write(repo, 'skills/pdf/scripts/fill.py', 'print("fill")')
  write(repo, 'skills/docx/SKILL.md', skillMd('docx'))
  write(repo, 'skills/broken/SKILL.md', 'no frontmatter')
  commit('init')
  url = `file://${repo}`

  const db = openDatabase({
    dbFile: join(dir, 'kanbrigade.db'),
    migrationsDir: resolve(import.meta.dirname, '../../drizzle'),
  })
  const bus = new EventBus()
  events = []
  bus.subscribe((event) => events.push(event))
  service = new SkillService(db, bus, skillsDir, () => DEFAULT_SETTINGS, DEFAULT_USER_ID)
})

describe('parseSkillFile', () => {
  it('reads the name and the description', () => {
    expect(parseSkillFile(skillMd('pdf', 'Fill PDFs'))).toEqual({
      name: 'pdf',
      description: 'Fill PDFs',
    })
  })

  it('refuses an invalid SKILL.md with a clear message', () => {
    expect(() => parseSkillFile('# Skill')).toThrow(/frontmatter/)
    expect(() => parseSkillFile('---\ndescription: x\n---\n')).toThrow(/name/)
    expect(() => parseSkillFile('---\nname: pdf\n---\n')).toThrow(/description/)
    expect(() => parseSkillFile(skillMd('Mon_Skill'))).toThrow(/Nom de skill invalide/)
    expect(() => parseSkillFile(skillMd('a--b'))).toThrow(/Nom de skill invalide/)
    expect(() => parseSkillFile('---\nname: [unclosed\n---\n')).toThrow(/illisible/)
    expect(() => parseSkillFile(skillMd('pdf', 'x'.repeat(1025)))).toThrow(/1024/)
  })
})

describe('editor', () => {
  it('creates, edits and deletes a skill', async () => {
    const skill = await service.create(skillMd('notes', 'Take notes'))
    expect(skill).toMatchObject({
      name: 'notes',
      description: 'Take notes',
      source: { type: 'editor' },
    })
    expect(readFileSync(join(skillsDir, 'notes', 'SKILL.md'), 'utf8')).toContain('Take notes')

    await service.edit('notes', skillMd('notes', 'Take better notes'))
    expect((await service.get('notes')).description).toBe('Take better notes')
    expect(await service.list()).toHaveLength(1)

    await service.delete('notes')
    expect(existsSync(join(skillsDir, 'notes'))).toBe(false)
    expect(await service.list()).toEqual([])
    expect(events.map((e) => e.type)).toEqual(['skill.updated', 'skill.updated', 'skill.deleted'])
  })

  it('refuses an invalid SKILL.md, a taken name and a rename', async () => {
    await expect(service.create('# Skill')).rejects.toMatchObject({ statusCode: 400 })
    await service.create(skillMd('notes'))
    await expect(service.create(skillMd('notes'))).rejects.toMatchObject({ statusCode: 409 })
    await expect(service.edit('notes', skillMd('other'))).rejects.toMatchObject({
      statusCode: 400,
    })
    await expect(service.edit('notes', 'broken')).rejects.toMatchObject({ statusCode: 400 })
    expect((await service.get('notes')).description).toBe('Skill notes')
    await expect(service.delete('absent')).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('git', () => {
  it('lists the skills of a repository, invalid ones flagged', async () => {
    const scan = await service.scanGit({ url })
    expect(scan.skills).toEqual([
      expect.objectContaining({
        path: 'skills/broken',
        error: expect.stringMatching(/frontmatter/),
      }),
      { path: 'skills/docx', name: 'docx', description: 'Skill docx', exists: false },
      { path: 'skills/pdf', name: 'pdf', description: 'Read and fill PDF forms', exists: false },
    ])
    expect(scan.commit).toMatch(/^[0-9a-f]{40}$/)
    expect((await service.scanGit({ url, path: 'skills/pdf' })).skills).toEqual([
      expect.objectContaining({ path: 'skills/pdf', name: 'pdf' }),
    ])
    await expect(service.scanGit({ url, path: 'absent' })).rejects.toThrow(/introuvable/)
    await expect(service.scanGit({ url, path: '../..' })).rejects.toMatchObject({
      statusCode: 400,
    })
    await expect(service.scanGit({ url: `${url}-absent` })).rejects.toMatchObject({
      statusCode: 400,
    })
  })

  it('imports the picked skills, with their files, and updates them', async () => {
    const first = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo }).toString().trim()
    const imported = await service.importGit({ url, ref: 'main', paths: ['skills/pdf'] })
    expect(imported).toEqual([
      expect.objectContaining({
        name: 'pdf',
        source: { type: 'git', url, ref: 'main', path: 'skills/pdf', commit: first },
      }),
    ])
    expect((await service.get('pdf')).files).toEqual(['SKILL.md', 'scripts/fill.py'])
    expect(existsSync(join(skillsDir, 'docx'))).toBe(false)
    expect((await service.scanGit({ url })).skills.find((s) => s.name === 'pdf')?.exists).toBe(true)
    await expect(service.importGit({ url, paths: ['skills/pdf'] })).rejects.toMatchObject({
      statusCode: 409,
    })
    await expect(service.importGit({ url, paths: ['skills/broken'] })).rejects.toThrow(
      /skills\/broken/,
    )

    write(repo, 'skills/pdf/SKILL.md', skillMd('pdf', 'Fill PDFs, v2'))
    write(repo, 'skills/pdf/reference.md', 'ref')
    const second = commit('v2')
    const updated = await service.update('pdf')
    expect(updated).toMatchObject({ description: 'Fill PDFs, v2', source: { commit: second } })
    expect((await service.get('pdf')).files).toEqual([
      'SKILL.md',
      'reference.md',
      'scripts/fill.py',
    ])
  })

  it('makes a git skill local once edited', async () => {
    await service.importGit({ url, paths: ['skills/docx'] })
    const edited = await service.edit('docx', skillMd('docx', 'Mine now'))
    expect(edited.source).toEqual({ type: 'editor' })
    await expect(service.update('docx')).rejects.toMatchObject({ statusCode: 409 })
  })
})

describe('zip', () => {
  const zip = (files: Zippable) => zipSync(files)

  it('imports every skill of an archive', async () => {
    const skills = await service.importZip(
      zip({
        'pdf/SKILL.md': strToU8(skillMd('pdf')),
        'pdf/scripts/run.sh': strToU8('echo'),
        'notes/SKILL.md': strToU8(skillMd('notes')),
        '__MACOSX/pdf/._SKILL.md': strToU8('junk'),
      }),
    )
    expect(skills.map((s) => s.name).sort()).toEqual(['notes', 'pdf'])
    expect(skills[0]!.source).toEqual({ type: 'zip' })
    expect((await service.get('pdf')).files).toEqual(['SKILL.md', 'scripts/run.sh'])
  })

  it('imports a skill at the root of the archive', async () => {
    await service.importZip(zip({ 'SKILL.md': strToU8(skillMd('solo')) }))
    expect((await service.list()).map((s) => s.name)).toEqual(['solo'])
  })

  it('refuses path traversal, symbolic links and archives without a valid skill', async () => {
    await expect(
      service.importZip(
        zip({ 'pdf/SKILL.md': strToU8(skillMd('pdf')), '../../evil.txt': strToU8('x') }),
      ),
    ).rejects.toThrow(/Chemin interdit/)
    await expect(
      service.importZip(zip({ '/etc/evil': strToU8('x'), 'SKILL.md': strToU8(skillMd('a')) })),
    ).rejects.toThrow(/Chemin absolu/)
    await expect(
      service.importZip(
        zip({
          'pdf/SKILL.md': strToU8(skillMd('pdf')),
          'pdf/link': [strToU8('/etc/passwd'), { os: 3, attrs: 0o120777 << 16 }],
        }),
      ),
    ).rejects.toThrow(/Lien symbolique/)
    await expect(service.importZip(zip({ 'README.md': strToU8('x') }))).rejects.toThrow(
      /aucun fichier SKILL.md/,
    )
    await expect(service.importZip(zip({ 'a/SKILL.md': strToU8('bad') }))).rejects.toThrow(
      /a\/SKILL.md/,
    )
    await expect(service.importZip(strToU8('not a zip'))).rejects.toMatchObject({
      statusCode: 400,
    })
    expect(await service.list()).toEqual([])
    expect(existsSync(join(dir, 'evil.txt'))).toBe(false)
  })

  it('normalizes the entries', () => {
    expect(archiveEntryPath('./pdf//SKILL.md')).toBe('pdf/SKILL.md')
    expect(archiveEntryPath('pdf/')).toBeUndefined()
    expect(() => archiveEntryPath('pdf\\..\\..\\x')).toThrow()
    expect(() => archiveEntryPath('C:/x')).toThrow()
  })
})
