import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { generateVAPIDKeys } from 'web-push'

export interface VapidKeys {
  publicKey: string
  privateKey: string
}

/**
 * VAPID keys of the instance, generated at the first start and kept in `DATA_DIR/vapid.json`:
 * the browsers' subscriptions are bound to the public key, so it must not change.
 */
export function loadVapidKeys(dataDir: string): VapidKeys {
  const file = join(dataDir, 'vapid.json')
  if (existsSync(file)) {
    const stored = JSON.parse(readFileSync(file, 'utf8')) as Partial<VapidKeys>
    if (stored.publicKey && stored.privateKey) {
      return { publicKey: stored.publicKey, privateKey: stored.privateKey }
    }
  }
  const keys = generateVAPIDKeys()
  writeFileSync(file, JSON.stringify(keys, null, 2), { mode: 0o600 })
  return keys
}
