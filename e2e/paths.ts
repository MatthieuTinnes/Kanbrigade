import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Port of the end-to-end server. */
export const E2E_PORT = Number(process.env.E2E_PORT ?? 4173)

/** Throwaway folder of the end-to-end server: its DATA_DIR and the fixture repositories. */
export const E2E_ROOT = process.env.E2E_ROOT ?? join(tmpdir(), `kanbrigade-e2e-${E2E_PORT}`)

/** Path of a fixture repository (`demo`, `other`) the tests create projects from. */
export const fixtureRepo = (name: string) => join(E2E_ROOT, 'fixtures', name)
