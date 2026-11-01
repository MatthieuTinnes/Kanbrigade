import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { basename, join, sep } from 'node:path'
import type { DevApk, Ticket } from '@kanbrigade/shared'
import { and, eq } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'
import type { Db } from '../db/client.js'
import { devApks } from '../db/schema.js'
import type { EventBus } from '../events/event-bus.js'
import { git } from '../lib/git.js'
import { apkDownloadPath } from '../forges/apk.js'
import { secretToken } from '../lib/ids.js'

type Row = typeof devApks.$inferSelect

/** Dossiers où Gradle ne range pas ses APK, parcourus pour rien. */
const SKIPPED_DIRS = new Set(['.git', '.gradle', '.idea', 'node_modules', 'intermediates'])
const MAX_DEPTH = 8

/**
 * APK construits par l'agent dev dans le worktree du ticket (projets Android avec le SDK) :
 * à la fin de l'agent, le dernier est copié dans le dossier des APK et servi sous un lien
 * aléatoire, comme ceux de la CI. Un par ticket : le suivant remplace le précédent.
 */
export class DevApkService {
  constructor(
    private readonly db: Db,
    private readonly events: EventBus,
    private readonly apksDir: string,
    private readonly log: FastifyBaseLogger,
  ) {
    // Les lignes partent avec le projet (cascade), et ses APK avec son dossier (ForgeService).
    events.subscribe((event) => {
      if (event.type === 'ticket.deleted') void this.#forget(event.projectId, event.ticketId)
    })
  }

  list(projectId?: string): DevApk[] {
    return this.db
      .select()
      .from(devApks)
      .where(projectId ? eq(devApks.projectId, projectId) : undefined)
      .all()
      .map(toDevApk)
  }

  /** Fichier de l'APK derrière un lien de téléchargement. */
  file(token: string): { path: string; fileName: string } | undefined {
    const row = this.db.select().from(devApks).where(eq(devApks.token, token)).get()
    return row && { path: join(this.apksDir, row.file), fileName: row.fileName }
  }

  /**
   * Met à disposition l'APK construit dans le worktree depuis `since` (le début de l'agent) ;
   * `undefined` si l'agent n'en a pas construit.
   */
  async publish(
    projectId: string,
    ticket: Pick<Ticket, 'id' | 'title'>,
    workdir: string,
    since: Date,
  ): Promise<DevApk | undefined> {
    const built = await findBuiltApk(workdir, since)
    if (!built) return undefined
    const sha = (await git(workdir, ['rev-parse', 'HEAD'])).trim()
    const token = secretToken()
    const file = join(projectId, `${ticket.id}-dev-${token}.apk`)
    await mkdir(join(this.apksDir, projectId), { recursive: true })
    await copyFile(built.path, join(this.apksDir, file))

    const previous = this.#row(projectId, ticket.id)
    const row: Row = {
      projectId,
      ticketId: ticket.id,
      token,
      fileName: basename(built.path),
      size: built.size,
      sha,
      file,
      readyAt: new Date().toISOString(),
    }
    this.db
      .insert(devApks)
      .values(row)
      .onConflictDoUpdate({ target: [devApks.projectId, devApks.ticketId], set: row })
      .run()
    if (previous) await rm(join(this.apksDir, previous.file), { force: true })

    const apk = toDevApk(row)
    this.log.info(
      { project: projectId, ticket: ticket.id, apk: row.fileName },
      'dev agent APK published',
    )
    this.events.publish({ type: 'devApk.updated', apk })
    this.events.publish({
      type: 'apk.ready',
      projectId,
      ticketId: ticket.id,
      ticketTitle: ticket.title,
      downloadPath: apk.downloadPath,
    })
    return apk
  }

  #row(projectId: string, ticketId: number): Row | undefined {
    return this.db
      .select()
      .from(devApks)
      .where(and(eq(devApks.projectId, projectId), eq(devApks.ticketId, ticketId)))
      .get()
  }

  async #forget(projectId: string, ticketId: number) {
    const row = this.#row(projectId, ticketId)
    if (!row) return
    this.db
      .delete(devApks)
      .where(and(eq(devApks.projectId, projectId), eq(devApks.ticketId, ticketId)))
      .run()
    await rm(join(this.apksDir, row.file), { force: true })
  }
}

/**
 * APK rangé par Gradle (`…/build/outputs/apk/<variante>/*.apk`) et modifié depuis `since` :
 * un build debug ou universel d'abord, un APK non signé en dernier, puis le plus récent.
 */
export async function findBuiltApk(
  workdir: string,
  since: Date,
): Promise<{ path: string; size: number } | undefined> {
  const found: { path: string; size: number; mtime: number }[] = []
  const walk = async (dir: string, depth: number) => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH && !SKIPPED_DIRS.has(entry.name)) await walk(path, depth + 1)
      } else if (entry.isFile() && entry.name.endsWith('.apk')) {
        if (!path.includes(`${sep}build${sep}outputs${sep}apk${sep}`)) continue
        const info = await stat(path)
        if (info.mtimeMs >= since.getTime()) {
          found.push({ path, size: info.size, mtime: info.mtimeMs })
        }
      }
    }
  }
  await walk(workdir, 0)
  found.sort((a, b) => rank(a.path) - rank(b.path) || b.mtime - a.mtime)
  return found[0] && { path: found[0].path, size: found[0].size }
}

const rank = (path: string) =>
  /unsigned/i.test(path) ? 2 : /universal|debug/i.test(basename(path)) ? 0 : 1

function toDevApk(row: Row): DevApk {
  return {
    projectId: row.projectId,
    ticketId: row.ticketId,
    fileName: row.fileName,
    size: row.size,
    sha: row.sha,
    downloadPath: apkDownloadPath(row.token, row.fileName),
    readyAt: row.readyAt,
  }
}
