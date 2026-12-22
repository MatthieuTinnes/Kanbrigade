import { randomBytes } from 'node:crypto'
import { link, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import {
  attachmentKind,
  attachmentMimeType,
  type ColumnId,
  CreateTicketBody,
  type InvalidTicketFile,
  sanitizeAttachmentName,
  slugify,
  Ticket,
  type TicketAttachment,
  TicketMeta,
  type TicketId,
} from '@kanbrigade/shared'
import matter from 'gray-matter'
import { prettifyError, ZodError } from 'zod'
import { parseFrontmatter } from '../lib/frontmatter.js'
import type { TicketChange, TicketOrigin, TicketPatch, TicketStore } from './ticket-store.js'

const FILE_RE = /^(\d+)-.*\.md$/

/**
 * One `<id>-<slug>.md` file per ticket, metadata in YAML frontmatter.
 * Attachments live in `attachments/<id>/`, keyed by id so that renaming a ticket moves nothing.
 *
 * Every operation goes through one queue: concurrent creations would take the same id, concurrent
 * updates would lose one another's fields, and a read could see a ticket mid-rename (its new file
 * written, the old one not yet removed).
 */
export class FsTicketStore implements TicketStore {
  #queue: Promise<unknown> = Promise.resolve()
  /** Invalid files already reported, `<file>:<error>`: reported once. */
  readonly #reported = new Set<string>()

  constructor(
    private readonly dir: string,
    /** End column of the project's workflow: reaching it sets `doneAt`. */
    private readonly doneColumn: () => ColumnId,
    /** Told about a ticket file that cannot be read, once per file and error. */
    private readonly onInvalid: (invalid: InvalidTicketFile) => void = () => undefined,
  ) {}

  async list(): Promise<Ticket[]> {
    return (await this.scan()).tickets
  }

  scan(): Promise<{ tickets: Ticket[]; invalid: InvalidTicketFile[] }> {
    return this.#serialize(() => this.#scan())
  }

  get(id: TicketId): Promise<Ticket | undefined> {
    return this.#serialize(async () => {
      const file = await this.#fileOf(id)
      return file ? this.#read(file) : undefined
    })
  }

  create(input: CreateTicketBody & { status: ColumnId }, meta: TicketOrigin = {}): Promise<Ticket> {
    return this.#serialize(() => this.#create(input, meta))
  }

  update(id: TicketId, patch: TicketPatch): Promise<TicketChange | undefined> {
    return this.#serialize(() => this.#update(id, patch))
  }

  delete(id: TicketId): Promise<boolean> {
    return this.#serialize(async () => {
      const file = await this.#fileOf(id)
      if (!file) return false
      await rm(join(this.dir, file))
      await rm(this.#attachmentsDir(id), { recursive: true, force: true })
      return true
    })
  }

  listAttachments(id: TicketId): Promise<TicketAttachment[]> {
    return this.#serialize(() => this.#listAttachments(id))
  }

  attachmentPath(id: TicketId, name: string): Promise<string | undefined> {
    return this.#serialize(() => this.#attachmentPath(id, name))
  }

  addAttachment(id: TicketId, name: string, data: Buffer): Promise<TicketAttachment> {
    return this.#serialize(() => this.#addAttachment(id, name, data))
  }

  deleteAttachment(id: TicketId, name: string): Promise<boolean> {
    return this.#serialize(async () => {
      const path = await this.#attachmentPath(id, name)
      if (!path) return false
      await rm(path)
      return true
    })
  }

  #serialize<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(task)
    this.#queue = result.catch(() => undefined)
    return result
  }

  /**
   * One invalid file (a `.kanban/` file of the repository edited by hand) must not take the whole
   * board down: it is left out and reported.
   */
  async #scan(): Promise<{ tickets: Ticket[]; invalid: InvalidTicketFile[] }> {
    const files = await this.#files()
    const tickets: Ticket[] = []
    const invalid: InvalidTicketFile[] = []
    for (const [index, result] of (
      await Promise.allSettled(files.map((file) => this.#read(file)))
    ).entries()) {
      if (result.status === 'fulfilled') {
        tickets.push(result.value)
        continue
      }
      const problem = { file: files[index]!, error: readError(result.reason) }
      invalid.push(problem)
      const key = `${problem.file}:${problem.error}`
      if (!this.#reported.has(key)) {
        this.#reported.add(key)
        this.onInvalid(problem)
      }
    }
    return { tickets: tickets.sort((a, b) => a.position - b.position), invalid }
  }

  /** Position after the other tickets of `status`. */
  #endOf(tickets: Ticket[], status: ColumnId, except?: TicketId): number {
    const column = tickets.filter((t) => t.status === status && t.id !== except)
    return Math.max(0, ...column.map((t) => t.position)) + 1
  }

  async #create(
    input: CreateTicketBody & { status: ColumnId },
    meta: TicketOrigin,
  ): Promise<Ticket> {
    const { title, body } = CreateTicketBody.parse(input)
    const { status } = input
    const { tickets } = await this.#scan()
    const now = new Date().toISOString()
    const ticket: Ticket = {
      // From the file names: an invalid file keeps its id.
      id: Math.max(0, ...(await this.#files()).map((f) => Number(FILE_RE.exec(f)![1]))) + 1,
      slug: slugify(title),
      title,
      status,
      position: this.#endOf(tickets, status),
      ...meta,
      createdAt: now,
      updatedAt: now,
      ...(status === this.doneColumn() && { doneAt: now }),
      body,
      attachments: [],
    }
    await this.#write(ticket)
    return ticket
  }

  async #update(id: TicketId, patch: TicketPatch): Promise<TicketChange | undefined> {
    const file = await this.#fileOf(id)
    if (!file) return undefined
    const current = await this.#read(file)
    const now = new Date().toISOString()
    const { position, ...rest } = patch
    const next: Ticket = { ...current, ...rest, updatedAt: now }
    if (position === 'end') {
      next.position = this.#endOf((await this.#scan()).tickets, next.status, id)
    } else if (position !== undefined) {
      next.position = position
    }
    if (next.status !== current.status) {
      const done = next.status === this.doneColumn()
      next.doneAt = done ? now : undefined
      if (!done) next.archivedAt = undefined
    }
    // The slug names the branch and the worktree: it stops following the title once they exist.
    if (patch.title && patch.title !== current.title && !current.branch) {
      next.slug = slugify(patch.title)
    }
    await this.#write(next)
    if (this.#fileName(next) !== file) await rm(join(this.dir, file))
    return { before: current, after: next }
  }

  async #listAttachments(id: TicketId): Promise<TicketAttachment[]> {
    const dir = this.#attachmentsDir(id)
    let names: string[]
    try {
      names = await readdir(dir)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    const attachments = await Promise.all(
      names
        .filter((name) => isAttachmentName(name))
        .map((name) => this.#attachment(join(dir, name), name)),
    )
    return attachments.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  async #attachmentPath(id: TicketId, name: string): Promise<string | undefined> {
    if (!isAttachmentName(name)) return undefined
    const names = await readdir(this.#attachmentsDir(id)).catch(() => [] as string[])
    return names.includes(name) ? join(this.#attachmentsDir(id), name) : undefined
  }

  async #addAttachment(id: TicketId, name: string, data: Buffer): Promise<TicketAttachment> {
    const safe = sanitizeAttachmentName(name)
    if (!isAttachmentName(safe)) throw new Error(`Unsupported attachment name: ${name}`)
    const dir = this.#attachmentsDir(id)
    await mkdir(dir, { recursive: true })
    // Atomic write: temporary file, then a hard link that fails instead of overwriting.
    const tmp = join(dir, `.${randomBytes(6).toString('hex')}.tmp`)
    await writeFile(tmp, data)
    try {
      const ext = extname(safe)
      const stem = safe.slice(0, safe.length - ext.length)
      for (let n = 0; ; n++) {
        const candidate = n === 0 ? safe : `${stem}-${n}${ext}`
        try {
          await link(tmp, join(dir, candidate))
          return await this.#attachment(join(dir, candidate), candidate)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        }
      }
    } finally {
      await rm(tmp, { force: true })
    }
  }

  #attachmentsDir(id: TicketId): string {
    // Absolute: agents get these paths through `get_ticket`.
    return resolve(this.dir, 'attachments', String(id))
  }

  async #attachment(path: string, name: string): Promise<TicketAttachment> {
    const info = await stat(path)
    const created = info.birthtimeMs > 0 ? info.birthtime : info.mtime
    return {
      name,
      size: info.size,
      mimeType: attachmentMimeType(name)!,
      kind: attachmentKind(name)!,
      createdAt: created.toISOString(),
    }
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
    const { data, content } = parseFrontmatter(await readFile(join(this.dir, file), 'utf8'))
    const meta = TicketMeta.parse(data)
    const slug = file.replace(/^\d+-/, '').replace(/\.md$/, '')
    return Ticket.parse({
      ...meta,
      slug,
      body: content.replace(/^\n/, '').replace(/\n$/, ''),
      attachments: await this.#listAttachments(meta.id),
    })
  }

  async #write(ticket: Ticket): Promise<void> {
    const path = join(this.dir, this.#fileName(ticket))
    // Atomic write: temporary file (its own, should two stores share the folder) then rename.
    // YAML has no `undefined`: a cleared field leaves the frontmatter.
    const meta = Object.fromEntries(
      Object.entries(TicketMeta.parse(ticket)).filter(([, value]) => value !== undefined),
    )
    const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`
    await writeFile(tmp, matter.stringify(`\n${ticket.body}`, meta))
    await rename(tmp, path)
  }
}

/** Why a ticket file cannot be read, on one line. */
function readError(error: unknown): string {
  if (error instanceof ZodError) return prettifyError(error).replace(/\s*\n\s*/g, ' ')
  return (error as Error).message.split('\n')[0] ?? String(error)
}

/** A sanitized name of an allowed type: rules out path traversal and temporary files. */
function isAttachmentName(name: string): boolean {
  return name !== '' && sanitizeAttachmentName(name) === name && attachmentKind(name) !== undefined
}
