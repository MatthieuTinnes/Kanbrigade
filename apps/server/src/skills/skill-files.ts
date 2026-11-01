import { copyFile, lstat, mkdir, readdir, readFile } from 'node:fs/promises'
import { join, posix, relative, sep } from 'node:path'
import { MAX_SKILL_DESCRIPTION_LENGTH, SkillName } from '@kanbrigade/shared'
import { Unzip, UnzipInflate } from 'fflate'
import matter from 'gray-matter'
import { HttpError } from '../lib/http-error.js'

export const SKILL_FILE = 'SKILL.md'

/** Size of a skill's files once extracted or copied, and of an archive's content. */
export const MAX_SKILL_CONTENT_SIZE = 50 * 1024 * 1024
const MAX_SKILL_FILES = 2000

/** Folders never copied into the library nor searched for skills. */
const IGNORED_DIRS = new Set(['.git', 'node_modules', '__MACOSX'])

const invalid = (message: string) => new HttpError(400, message)

/** Name and description from the frontmatter of a `SKILL.md`; a clear error when invalid. */
export function parseSkillFile(content: string): { name: SkillName; description: string } {
  if (!matter.test(content)) {
    throw invalid(
      'SKILL.md doit commencer par un frontmatter YAML (entre deux lignes ---) avec name et description',
    )
  }
  let data: Record<string, unknown>
  try {
    // Options given: gray-matter caches the result otherwise, even a failed parse.
    data = matter(content, {}).data
  } catch (error) {
    throw invalid(`Frontmatter de SKILL.md illisible : ${(error as Error).message.split('\n')[0]}`)
  }
  const { name, description } = data
  if (typeof name !== 'string' || !name.trim()) {
    throw invalid('Le frontmatter de SKILL.md n’a pas de champ name')
  }
  if (!SkillName.safeParse(name).success) {
    throw invalid(
      `Nom de skill invalide « ${name} » : lettres minuscules, chiffres et tirets, 64 caractères maximum`,
    )
  }
  if (typeof description !== 'string' || !description.trim()) {
    throw invalid('Le frontmatter de SKILL.md n’a pas de champ description')
  }
  if (description.length > MAX_SKILL_DESCRIPTION_LENGTH) {
    throw invalid(
      `La description du skill dépasse ${MAX_SKILL_DESCRIPTION_LENGTH} caractères (${description.length})`,
    )
  }
  return { name, description: description.trim() }
}

/** Reads and validates the `SKILL.md` of a folder. */
export async function readSkillDir(dir: string): Promise<{ name: SkillName; description: string }> {
  const file = join(dir, SKILL_FILE)
  const stats = await lstat(file).catch(() => undefined)
  if (!stats?.isFile()) throw invalid('Le dossier du skill n’a pas de fichier SKILL.md')
  return parseSkillFile(await readFile(file, 'utf8'))
}

/**
 * Folders holding a `SKILL.md` under `root` (itself included), as paths relative to it. A skill's
 * folder is not searched further: its subfolders are its resources. Symbolic links are ignored.
 */
export async function findSkillDirs(root: string, maxDepth = 6): Promise<string[]> {
  const found: string[] = []
  async function walk(dir: string, depth: number) {
    const entries = await readdir(dir, { withFileTypes: true })
    if (entries.some((e) => e.isFile() && e.name === SKILL_FILE)) {
      found.push(relative(root, dir).split(sep).join('/'))
      return
    }
    if (depth >= maxDepth) return
    for (const entry of entries) {
      if (entry.isDirectory() && !IGNORED_DIRS.has(entry.name)) {
        await walk(join(dir, entry.name), depth + 1)
      }
    }
  }
  await walk(root, 0)
  return found.sort()
}

/** Files of a skill, relative to its folder, sorted. */
export async function listSkillFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort()
}

/**
 * Copies a skill's folder: regular files and folders only (a symbolic link could point outside
 * the skill), without `.git`, within the size limits.
 */
export async function copySkillDir(source: string, target: string): Promise<void> {
  let size = 0
  let count = 0
  async function copy(from: string, to: string) {
    await mkdir(to, { recursive: true })
    for (const entry of await readdir(from, { withFileTypes: true })) {
      const src = join(from, entry.name)
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) await copy(src, join(to, entry.name))
      } else if (entry.isFile()) {
        size += (await lstat(src)).size
        if (++count > MAX_SKILL_FILES || size > MAX_SKILL_CONTENT_SIZE) {
          throw new HttpError(
            413,
            `Skill trop volumineux : ${MAX_SKILL_FILES} fichiers et ${MAX_SKILL_CONTENT_SIZE / 1024 / 1024} Mo maximum`,
          )
        }
        await copyFile(src, join(to, entry.name))
      }
    }
  }
  await copy(source, target)
}

/**
 * Normalized path of an archive entry; `undefined` for a folder or macOS metadata. An absolute
 * path or a `..` segment is refused: it could write outside the extraction folder.
 */
export function archiveEntryPath(name: string): string | undefined {
  const path = name.replaceAll('\\', '/')
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path)) {
    throw invalid(`Chemin absolu interdit dans l’archive : ${name}`)
  }
  const segments = path.split('/').filter((s) => s && s !== '.')
  if (segments.includes('..')) throw invalid(`Chemin interdit dans l’archive : ${name}`)
  if (path.endsWith('/') || !segments.length || IGNORED_DIRS.has(segments[0]!)) return undefined
  return posix.join(...segments)
}

/** Entries of the zip's central directory that are symbolic links (Unix mode `S_IFLNK`). */
export function zipSymlinks(data: Uint8Array): Set<string> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let end = -1
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end < 0) throw invalid('Archive zip invalide')
  const links = new Set<string>()
  const decoder = new TextDecoder()
  let offset = view.getUint32(end + 16, true)
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (offset + 46 > data.length || view.getUint32(offset, true) !== 0x02014b50) {
      throw invalid('Archive zip invalide')
    }
    const madeBy = view.getUint16(offset + 4, true) >> 8
    const nameLength = view.getUint16(offset + 28, true)
    const length =
      46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true)
    const mode = view.getUint32(offset + 38, true) >>> 16
    if (madeBy === 3 && (mode & 0o170000) === 0o120000) {
      links.add(decoder.decode(data.subarray(offset + 46, offset + 46 + nameLength)))
    }
    offset += length
  }
  return links
}

/**
 * Files of a zip archive, in memory, by normalized path. Refuses path traversal and symbolic
 * links, and stops past `MAX_SKILL_CONTENT_SIZE` of extracted data (zip bomb).
 */
export function readZip(data: Uint8Array): Map<string, Uint8Array> {
  const links = zipSymlinks(data)
  const files = new Map<string, Uint8Array>()
  let total = 0
  let failure: Error | undefined
  const unzip = new Unzip((file) => {
    if (failure) return
    let path: string | undefined
    try {
      path = archiveEntryPath(file.name)
    } catch (error) {
      failure = error as Error
      return
    }
    if (links.has(file.name)) {
      failure = invalid(`Lien symbolique interdit dans l’archive : ${file.name}`)
      return
    }
    if (!path) return
    const target = path
    const chunks: Uint8Array[] = []
    file.ondata = (error, chunk, final) => {
      if (failure) return
      if (error) {
        failure = invalid(`Archive zip invalide : ${error.message}`)
        return
      }
      total += chunk.length
      if (total > MAX_SKILL_CONTENT_SIZE || files.size >= MAX_SKILL_FILES) {
        failure = new HttpError(
          413,
          `Archive trop volumineuse une fois extraite (${MAX_SKILL_CONTENT_SIZE / 1024 / 1024} Mo et ${MAX_SKILL_FILES} fichiers maximum)`,
        )
        file.terminate()
        return
      }
      chunks.push(chunk)
      if (final) files.set(target, Buffer.concat(chunks))
    }
    file.start()
  })
  unzip.register(UnzipInflate)
  try {
    unzip.push(data, true)
  } catch (error) {
    failure ??= invalid(`Archive zip invalide : ${(error as Error).message}`)
  }
  if (failure) throw failure
  return files
}
