import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FsTicketStore } from './fs-ticket-store.js'
import type { InvalidTicketFile } from '@kanbrigade/shared'

let dir: string
let store: FsTicketStore
let reported: InvalidTicketFile[]

beforeEach(() => {
  reported = []
  dir = mkdtempSync(join(tmpdir(), 'kanbrigade-tickets-'))
  store = new FsTicketStore(
    dir,
    () => 'done',
    (invalid) => reported.push(invalid),
  )
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('FsTicketStore renaming', () => {
  it('renames the file while the ticket has no branch', async () => {
    const { id } = await store.create({ title: 'Login', status: 'backlog' })
    const renamed = (await store.update(id, { title: 'Connexion' }))?.after
    expect(renamed).toMatchObject({ title: 'Connexion', slug: 'connexion' })
    expect(await readdir(dir)).toEqual([`${id}-connexion.md`])
  })

  it('keeps the slug once the ticket has a branch', async () => {
    const { id } = await store.create({ title: 'Login', status: 'backlog' })
    await store.update(id, { branch: `ticket/${id}-login` })
    const renamed = (await store.update(id, { title: 'Connexion' }))?.after
    expect(renamed).toMatchObject({ title: 'Connexion', slug: 'login' })
    expect(await store.get(id)).toMatchObject({ title: 'Connexion', slug: 'login' })
    expect(await readdir(dir)).toEqual([`${id}-login.md`])
  })
})

describe('FsTicketStore done and archived', () => {
  it('dates the arrival in Done, and clears it with the archiving when the ticket leaves', async () => {
    const { id } = await store.create({ title: 'Login', status: 'review' })
    expect((await store.get(id))?.doneAt).toBeUndefined()

    const done = (await store.update(id, { status: 'done' }))?.after
    expect(done?.doneAt).toBe(done?.updatedAt)
    await store.update(id, { archivedAt: '2026-11-01T00:00:00.000Z' })
    // Another change in Done keeps both dates.
    expect((await store.update(id, { title: 'Connexion' }))?.after).toMatchObject({
      doneAt: done?.doneAt,
      archivedAt: '2026-11-01T00:00:00.000Z',
    })

    const reopened = (await store.update(id, { status: 'dev' }))?.after
    expect(reopened?.doneAt).toBeUndefined()
    expect(reopened?.archivedAt).toBeUndefined()
    const file = readFileSync(join(dir, `${id}-connexion.md`), 'utf8')
    expect(file).not.toMatch(/doneAt|archivedAt/)
  })

  it('unarchives a ticket without moving it', async () => {
    const { id } = await store.create({ title: 'Login', status: 'done' })
    expect((await store.get(id))?.doneAt).toBeDefined()
    await store.update(id, { archivedAt: '2026-11-01T00:00:00.000Z' })

    const ticket = (await store.update(id, { archivedAt: undefined }))?.after

    expect(ticket).toMatchObject({ status: 'done', archivedAt: undefined })
    expect((await store.get(id))?.archivedAt).toBeUndefined()
  })
})

describe('FsTicketStore attachments', () => {
  it('stores attachments in attachments/<id>/ and lists them on the ticket', async () => {
    const { id } = await store.create({ title: 'Login', status: 'backlog' })
    const added = await store.addAttachment(id, 'capture.png', Buffer.from('png'))
    expect(added).toMatchObject({ name: 'capture.png', size: 3, kind: 'image' })
    expect(added.mimeType).toBe('image/png')
    await store.addAttachment(id, 'server.log', Buffer.from('boom\n'))

    expect(existsSync(join(dir, 'attachments', String(id), 'capture.png'))).toBe(true)
    const ticket = await store.get(id)
    expect(ticket?.attachments.map((a) => a.name).sort()).toEqual(['capture.png', 'server.log'])
    expect((await store.list())[0]?.attachments).toHaveLength(2)
    // Never written to the frontmatter, and the folder is not taken for a ticket.
    expect(readFileSync(join(dir, `${id}-login.md`), 'utf8')).not.toContain('attachments')
    expect(await store.list()).toHaveLength(1)
  })

  it('sanitizes names and suffixes duplicates instead of overwriting', async () => {
    const { id } = await store.create({ title: 'Login', status: 'backlog' })
    expect(
      (await store.addAttachment(id, '../../Capture d’écran.png', Buffer.from('a'))).name,
    ).toBe('Capture-d-ecran.png')
    expect((await store.addAttachment(id, 'capture.png', Buffer.from('1'))).name).toBe(
      'capture.png',
    )
    expect((await store.addAttachment(id, 'capture.png', Buffer.from('2'))).name).toBe(
      'capture-1.png',
    )
    expect((await store.addAttachment(id, 'capture.png', Buffer.from('3'))).name).toBe(
      'capture-2.png',
    )
    const path = await store.attachmentPath(id, 'capture.png')
    expect(readFileSync(path!, 'utf8')).toBe('1')
    // No temporary file left behind.
    expect(await readdir(join(dir, 'attachments', String(id)))).toHaveLength(4)
    await expect(store.addAttachment(id, 'logo.svg', Buffer.from('<svg/>'))).rejects.toThrow()
  })

  it('only resolves existing, safe attachment names', async () => {
    const { id } = await store.create({ title: 'Login', status: 'backlog' })
    await store.addAttachment(id, 'notes.txt', Buffer.from('x'))
    expect(await store.attachmentPath(id, 'notes.txt')).toBe(
      join(dir, 'attachments', String(id), 'notes.txt'),
    )
    expect(await store.attachmentPath(id, 'absent.txt')).toBeUndefined()
    expect(await store.attachmentPath(id, '../1-login.md')).toBeUndefined()
    expect(await store.attachmentPath(id, '../../etc/passwd')).toBeUndefined()
    expect(await store.attachmentPath(2, 'notes.txt')).toBeUndefined()
  })

  it('deletes an attachment', async () => {
    const { id } = await store.create({ title: 'Login', status: 'backlog' })
    await store.addAttachment(id, 'notes.txt', Buffer.from('x'))
    expect(await store.deleteAttachment(id, 'notes.txt')).toBe(true)
    expect(await store.deleteAttachment(id, 'notes.txt')).toBe(false)
    expect((await store.get(id))?.attachments).toEqual([])
  })

  it('keeps attachments when the ticket is renamed and deletes them with the ticket', async () => {
    const { id } = await store.create({ title: 'Login', status: 'backlog' })
    await store.addAttachment(id, 'notes.txt', Buffer.from('x'))
    const renamed = (await store.update(id, { title: 'Connexion' }))?.after
    expect(renamed?.slug).toBe('connexion')
    expect((await store.get(id))?.attachments.map((a) => a.name)).toEqual(['notes.txt'])

    expect(await store.delete(id)).toBe(true)
    expect(existsSync(join(dir, 'attachments', String(id)))).toBe(false)
  })
})

describe('FsTicketStore concurrency', () => {
  it('gives concurrent creations distinct ids', async () => {
    const created = await Promise.all(
      ['Alpha', 'Beta', 'Gamma'].map((title) => store.create({ title, status: 'backlog' })),
    )
    expect(created.map((ticket) => ticket.id)).toEqual([1, 2, 3])
    expect((await readdir(dir)).sort()).toEqual(['1-alpha.md', '2-beta.md', '3-gamma.md'])
  })

  it('keeps every field of concurrent updates', async () => {
    const { id } = await store.create({ title: 'Login', body: 'old', status: 'backlog' })
    await Promise.all([
      store.update(id, { body: 'new' }),
      store.update(id, { prUrl: 'https://github.com/me/app/pull/1' }),
      store.update(id, { title: 'Sign in' }),
    ])
    expect(await store.get(id)).toMatchObject({
      title: 'Sign in',
      body: 'new',
      prUrl: 'https://github.com/me/app/pull/1',
    })
    expect(await readdir(dir)).toEqual([`${id}-sign-in.md`])
  })
})

describe('FsTicketStore positions', () => {
  it('puts a moved ticket at the end of its new column, inside the queue', async () => {
    const [a, b, c] = await Promise.all(
      ['Alpha', 'Beta', 'Gamma'].map((title) => store.create({ title, status: 'backlog' })),
    )
    await store.create({ title: 'Delta', status: 'dev' })
    const moved = await Promise.all(
      [a!, b!, c!].map((t) => store.update(t.id, { status: 'dev', position: 'end' })),
    )
    expect(moved.map((change) => change?.after.position)).toEqual([2, 3, 4])
    expect(moved[0]?.before).toMatchObject({ status: 'backlog', position: 1 })
  })
})

describe('FsTicketStore invalid files', () => {
  it('leaves an unreadable file out of the board, reports it once, and keeps its id', async () => {
    await store.create({ title: 'Login', status: 'backlog' })
    writeFileSync(join(dir, '2-broken.md'), '---\nid: 2\ntitle: Broken\n---\nBody\n')
    writeFileSync(join(dir, '3-yaml.md'), '---\nid: [3\n---\n')

    const { tickets, invalid } = await store.scan()
    expect(tickets.map((t) => t.title)).toEqual(['Login'])
    expect(invalid.map((i) => i.file)).toEqual(['2-broken.md', '3-yaml.md'])
    expect(invalid[0]?.error).toMatch(/status/)
    expect(await store.list()).toHaveLength(1)
    expect(reported).toHaveLength(2)

    expect((await store.create({ title: 'Next', status: 'backlog' })).id).toBe(4)
  })
})
