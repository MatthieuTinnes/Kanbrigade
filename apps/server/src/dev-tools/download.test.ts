import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { download } from './download.js'

const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-download-'))
const content = 'archive du SDK'
let server: Server
let url: string

beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === '/archive.zip') response.end(content)
    else response.writeHead(404).end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('download', () => {
  it('écrit le fichier quand son empreinte est la bonne', async () => {
    const file = join(dir, 'ok.zip')
    const hex = createHash('sha256').update(content).digest('hex')
    await download(`${url}/archive.zip`, file, { algorithm: 'sha256', hex })
    expect(readFileSync(file, 'utf8')).toBe(content)
  })

  it('refuse une empreinte inattendue ou une erreur HTTP', async () => {
    const hex = '0'.repeat(40)
    await expect(
      download(`${url}/archive.zip`, join(dir, 'ko.zip'), { algorithm: 'sha1', hex }),
    ).rejects.toThrow('Empreinte inattendue')
    await expect(download(`${url}/absent.zip`, join(dir, 'absent.zip'))).rejects.toThrow('HTTP 404')
  })
})
