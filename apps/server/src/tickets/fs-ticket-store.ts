import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  CreateTicketBody,
  slugify,
  Ticket,
  TicketMeta,
  type TicketId,
  type UpdateTicketBody,
} from '@kanbrigade/shared'
import matter from 'gray-matter'
import type { TicketStore } from './ticket-store.js'

const FILE_RE = /^(\d+)-.*\.md$/

/** Un fichier `<id>-<slug>.md` par ticket, métadonnées en frontmatter YAML. */
export class FsTicketStore implements TicketStore {
  constructor(private readonly dir: string) {}

  async list(): Promise<Ticket[]> {
    const files = await this.#files()
    const tickets = await Promise.all(files.map((file) => this.#read(file)))
    return tickets.sort((a, b) => a.position - b.position)
  }

  async get(id: TicketId): Promise<Ticket | undefined> {
    const file = await this.#fileOf(id)
    return file ? this.#read(file) : undefined
  }

  async create(input: CreateTicketBody): Promise<Ticket> {
    const { title, body, status } = CreateTicketBody.parse(input)
    const tickets = await this.list()
    const now = new Date().toISOString()
    const ticket: Ticket = {
      id: Math.max(0, ...tickets.map((t) => t.id)) + 1,
      slug: slugify(title),
      title,
      status,
      position:
        Math.max(0, ...tickets.filter((t) => t.status === status).map((t) => t.position)) + 1,
      createdAt: now,
      updatedAt: now,
      body,
    }
    await this.#write(ticket)
    return ticket
  }

  async update(id: TicketId, patch: UpdateTicketBody): Promise<Ticket | undefined> {
    const file = await this.#fileOf(id)
    if (!file) return undefined
    const current = await this.#read(file)
    const next: Ticket = { ...current, ...patch, updatedAt: new Date().toISOString() }
    if (patch.title && patch.title !== current.title) next.slug = slugify(patch.title)
    await this.#write(next)
    if (this.#fileName(next) !== file) await rm(join(this.dir, file))
    return next
  }

  async delete(id: TicketId): Promise<boolean> {
    const file = await this.#fileOf(id)
    if (!file) return false
    await rm(join(this.dir, file))
    return true
  }

  async #files(): Promise<string[]> {
    await mkdir(this.dir, { recursive: true })
    return (await readdir(this.dir)).filter((f) => FILE_RE.test(f))
  }

  async #fileOf(id: TicketId): Promise<string | undefined> {
    return (await this.#files()).find((f) => Number(FILE_RE.exec(f)?.[1]) === id)
  }

  #fileName(ticket: Pick<Ticket, 'id' | 'slug'>): string {
    return `${ticket.id}-${ticket.slug}.md`
  }

  async #read(file: string): Promise<Ticket> {
    const { data, content } = matter(await readFile(join(this.dir, file), 'utf8'))
    const meta = TicketMeta.parse(data)
    const slug = file.replace(/^\d+-/, '').replace(/\.md$/, '')
    return Ticket.parse({ ...meta, slug, body: content.replace(/^\n/, '').replace(/\n$/, '') })
  }

  async #write(ticket: Ticket): Promise<void> {
    const path = join(this.dir, this.#fileName(ticket))
    // Écriture atomique : fichier temporaire puis renommage.
    await writeFile(`${path}.tmp`, matter.stringify(`\n${ticket.body}`, TicketMeta.parse(ticket)))
    await rename(`${path}.tmp`, path)
  }
}
