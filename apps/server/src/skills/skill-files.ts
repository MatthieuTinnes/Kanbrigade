import { copyFile, lstat, mkdir, readdir, readFile } from 'node:fs/promises'
import { join, posix, relative, sep } from 'node:path'
import { MAX_SKILL_DESCRIPTION_LENGTH, SkillName } from '@kanbrigade/shared'
import { Unzip, UnzipInflate } from 'fflate'
import { parseFrontmatter } from '../lib/frontmatter.js'
import { badRequest, HttpError } from '../lib/http-error.js'

export const SKILL_FILE = 'SKILL.md'

/** Size of a skill's files once extracted or copied, and of an archive's content. */
const MAX_SKILL_CONTENT_SIZE = 50 * 1024 * 1024
const MAX_SKILL_FILES = 2000

/** Folders never copied into the library nor searched for skills. */
const IGNORED_DIRS = new Set(['.git', 'node_modules', '__MACOSX'])

/**
 * Name and description from the frontmatter of a `SKILL.md`; a clear error when invalid. `file`:
 * the path the errors name.
 */
export function parseSkillFile(
  content: string,
  file = SKILL_FILE,
): { name: SkillName; description: string } {
  if (!content.startsWith('---')) throw badRequest('skillFrontmatterMissing', { file })
  let data: Record<string, unknown>
  try {
    data = parseFrontmatter(content).data
  } catch (error) {
    throw badRequest('skillFrontmatterUnreadable', {
      file,
      detail: (error as Error).message.split('\n')[0] ?? '',
    })
  }
  const { name, description } = data
  if (typeof name !== 'string' || !name.trim()) throw badRequest('skillNameMissing', { file })
  if (!SkillName.safeParse(name).success) {
    throw badRequest('skillNameInvalid', { file, name })
  }
  if (typeof description !== 'string' || !description.trim()) {
    throw badRequest('skillDescriptionMissing', { file })
  }
  if (description.length > MAX_SKILL_DESCRIPTION_LENGTH) {
    throw badRequest('skillDescriptionTooLong', {
      file,
      max: MAX_SKILL_DESCRIPTION_LENGTH,
      length: description.length,
    })
  }
  return { name, description: description.trim() }
}

/** Reads and validates the `SKILL.md` of a folder; `path`: the folder the errors name. */
export async function readSkillDir(
  dir: string,
  path = '',
): Promise<{ name: SkillName; description: string }> {
  const file = join(dir, SKILL_FILE)
  const shown = path ? `${path}/${SKILL_FILE}` : SKILL_FILE
  const stats = await lstat(file).catch(() => undefined)
  if (!stats?.isFile()) throw badRequest('skillFileMissing', { file: shown })
  return parseSkillFile(await readFile(file, 'utf8'), shown)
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
          throw new HttpError(413, 'skillTooLarge', {
            files: MAX_SKILL_FILES,
            max: MAX_SKILL_CONTENT_SIZE / 1024 / 1024,
          })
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
    throw badRequest('archiveAbsolutePath', { name })
  }
  const segments = path.split('/').filter((s) => s && s !== '.')
  if (segments.includes('..')) throw badRequest('archiveForbiddenPath', { name })
  if (path.endsWith('/') || !segments.length || IGNORED_DIRS.has(segments[0]!)) return undefined
  return posix.join(...segments)
}

/** Entries of the zip's central directory that are symbolic links (Unix mode `S_IFLNK`). */
function zipSymlinks(data: Uint8Array): Set<string> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let end = -1
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end < 0) throw badRequest('archiveInvalid')
  const links = new Set<string>()
  const decoder = new TextDecoder()
  let offset = view.getUint32(end + 16, true)
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (offset + 46 > data.length || view.getUint32(offset, true) !== 0x02014b50) {
      throw badRequest('archiveInvalid')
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
      failure = badRequest('archiveSymlink', { name: file.name })
      return
    }
    if (!path) return
    const target = path
    const chunks: Uint8Array[] = []
    file.ondata = (error, chunk, final) => {
      if (failure) return
      if (error) {
        failure = badRequest('archiveCorrupt', { detail: error.message })
        return
      }
      total += chunk.length
      if (total > MAX_SKILL_CONTENT_SIZE || files.size >= MAX_SKILL_FILES) {
        failure = new HttpError(413, 'archiveExtractedTooLarge', {
          max: MAX_SKILL_CONTENT_SIZE / 1024 / 1024,
          files: MAX_SKILL_FILES,
        })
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
    failure ??= badRequest('archiveCorrupt', { detail: (error as Error).message })
  }
  if (failure) throw failure
  return files
}
