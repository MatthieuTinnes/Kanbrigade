import { basename } from 'node:path'
import { unzipSync } from 'fflate'
import type { ArtifactRef } from './forge-client.js'

/** Download link of a published APK (`/api/apks/<token>/<file>`), for the UI and its QR codes. */
export function apkDownloadPath(token: string, fileName: string): string {
  return `/api/apks/${token}/${encodeURIComponent(fileName)}`
}

/** Larger artifacts are not downloaded. */
const MAX_ARTIFACT_BYTES = 512 * 1024 * 1024

/**
 * Artefacts susceptibles de contenir un APK, les plus probables d'abord. Les autres
 * (rapports de tests, journaux…) ne sont pas téléchargés.
 */
export function apkCandidates(artifacts: readonly ArtifactRef[]): ArtifactRef[] {
  const score = (a: ArtifactRef) =>
    /apk/i.test(a.name) ? 0 : /android|assemble|debug|release/i.test(a.name) ? 1 : 2
  return artifacts
    .filter((a) => score(a) < 2 || /^(app|build|outputs?)$/i.test(a.name))
    .filter((a) => (a.size ?? 0) <= MAX_ARTIFACT_BYTES)
    .sort((a, b) => score(a) - score(b))
}

/** Premier APK de l'archive (on préfère un build debug ou universel). */
export function extractApk(zip: Uint8Array): { fileName: string; data: Uint8Array } | undefined {
  const files = unzipSync(zip, { filter: (file) => file.name.toLowerCase().endsWith('.apk') })
  const names = Object.keys(files).sort(
    (a, b) => rank(a) - rank(b) || a.length - b.length || a.localeCompare(b),
  )
  const name = names[0]
  return name ? { fileName: basename(name), data: files[name]! } : undefined
}

const rank = (name: string) => (/universal|debug/i.test(name) ? 0 : 1)
