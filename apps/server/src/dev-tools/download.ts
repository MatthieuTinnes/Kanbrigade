import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'

const DOWNLOAD_TIMEOUT_MS = 15 * 60_000

/** Empreinte publiée avec l'archive, vérifiée pendant le téléchargement. */
export interface Checksum {
  algorithm: 'sha1' | 'sha256'
  hex: string
}

/** Télécharge `url` dans `file`, en flux : les archives du JDK et du SDK Android font 150 à 200 Mo. */
export async function download(url: string, file: string, checksum?: Checksum): Promise<void> {
  const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
  if (!response.ok || !response.body) {
    throw new Error(`Téléchargement de ${url} : HTTP ${response.status}`)
  }
  const hash = checksum && createHash(checksum.algorithm)
  await pipeline(
    Readable.fromWeb(response.body as ReadableStream<Uint8Array>),
    new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        hash?.update(chunk)
        callback(null, chunk)
      },
    }),
    createWriteStream(file),
  )
  const actual = hash?.digest('hex')
  if (checksum && actual !== checksum.hex) {
    throw new Error(`Empreinte inattendue pour ${url} : ${actual} au lieu de ${checksum.hex}`)
  }
}
