import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FsTicketStore } from './fs-ticket-store.js'

let dir: string
let store: FsTicketStore

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kanbrigade-tickets-'))
  store = new FsTicketStore(dir)
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('FsTicketStore renaming', () => {
  it('renames the file while the ticket has no branch', async () => {
    const { id } = await store.create({ title: 'Login' })
    const renamed = await store.update(id, { title: 'Connexion' })
    expect(renamed).toMatchObject({ title: 'Connexion', slug: 'connexion' })
    expect(await readdir(dir)).toEqual([`${id}-connexion.md`])
  })

  it('keeps the slug once the ticket has a branch', async () => {
    const { id } = await store.create({ title: 'Login' })
    await store.update(id, { branch: `ticket/${id}-login` })
    const renamed = await store.update(id, { title: 'Connexion' })
    expect(renamed).toMatchObject({ title: 'Connexion', slug: 'login' })
    expect(await store.get(id)).toMatchObject({ title: 'Connexion', slug: 'login' })
    expect(await readdir(dir)).toEqual([`${id}-login.md`])
  })
})

describe('FsTicketStore attachments', () => {
  it('stores attachments in attachments/<id>/ and lists them on the ticket', async () => {
    const { id } = await store.create({ title: 'Login' })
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
    const { id } = await store.create({ title: 'Login' })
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
    const { id } = await store.create({ title: 'Login' })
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
    const { id } = await store.create({ title: 'Login' })
    await store.addAttachment(id, 'notes.txt', Buffer.from('x'))
    expect(await store.deleteAttachment(id, 'notes.txt')).toBe(true)
    expect(await store.deleteAttachment(id, 'notes.txt')).toBe(false)
    expect((await store.get(id))?.attachments).toEqual([])
  })

  it('keeps attachments when the ticket is renamed and deletes them with the ticket', async () => {
    const { id } = await store.create({ title: 'Login' })
    await store.addAttachment(id, 'notes.txt', Buffer.from('x'))
    const renamed = await store.update(id, { title: 'Connexion' })
    expect(renamed?.slug).toBe('connexion')
    expect((await store.get(id))?.attachments.map((a) => a.name)).toEqual(['notes.txt'])

    expect(await store.delete(id)).toBe(true)
    expect(existsSync(join(dir, 'attachments', String(id)))).toBe(false)
  })
})
