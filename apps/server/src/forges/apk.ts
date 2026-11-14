import { basename } from 'node:path'
import { unzip, unzipSync, type Unzipped } from 'fflate'
import type { ArtifactRef } from './forge-client.js'

/** Download link of a published APK (`/api/apks/<token>/<file>`), for the UI and its QR codes. */
export function apkDownloadPath(token: string, fileName: string): string {
  return `/api/apks/${token}/${encodeURIComponent(fileName)}`
}

/** Larger artifacts are not downloaded. */
const MAX_ARTIFACT_BYTES = 512 * 1024 * 1024

/**
 * Artifacts likely to contain an APK, the most likely first. The others
 * (test reports, logs…) are not downloaded.
 */
export function apkCandidates(artifacts: readonly ArtifactRef[]): ArtifactRef[] {
  const score = (a: ArtifactRef) =>
    /apk/i.test(a.name) ? 0 : /android|assemble|debug|release/i.test(a.name) ? 1 : 2
  return artifacts
    .filter((a) => score(a) < 2 || /^(app|build|outputs?)$/i.test(a.name))
    .filter((a) => (a.size ?? 0) <= MAX_ARTIFACT_BYTES)
    .sort((a, b) => score(a) - score(b))
}

/** Larger APKs are not extracted: the archive's directory gives their size before inflating. */
const MAX_APK_BYTES = MAX_ARTIFACT_BYTES

/**
 * First APK of the archive (a debug or universal build is preferred). Only that one is inflated,
 * into a buffer of its declared size, which caps the memory a crafted archive can take, and in a
 * worker thread: hundreds of megabytes would freeze the server meanwhile. Listing the archive
 * only reads its directory.
 */
export async function extractApk(
  zip: Uint8Array,
): Promise<{ fileName: string; data: Uint8Array } | undefined> {
  const names: string[] = []
  unzipSync(zip, {
    filter: (file) => {
      if (file.name.toLowerCase().endsWith('.apk') && file.originalSize <= MAX_APK_BYTES) {
        names.push(file.name)
      }
      // Nothing is inflated while the archive is listed.
      return false
    },
  })
  names.sort((a, b) => apkRank(a) - apkRank(b) || a.length - b.length || a.localeCompare(b))
  const name = names[0]
  if (!name) return undefined
  const files = await new Promise<Unzipped>((resolve, reject) =>
    unzip(zip, { filter: (file) => file.name === name }, (error, data) =>
      error ? reject(error) : resolve(data),
    ),
  )
  const data = files[name]
  return data && { fileName: basename(name), data }
}

/** Order of preference of the APKs of a build: debug or universal first, unsigned last. */
export const apkRank = (path: string) =>
  /unsigned/i.test(basename(path)) ? 2 : /universal|debug/i.test(basename(path)) ? 0 : 1
