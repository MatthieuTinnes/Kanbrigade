import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { acceptLicenses } from './android-sdk.js'

const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-android-'))

afterAll(() => rmSync(dir, { recursive: true, force: true }))

/**
 * Fake sdkmanager: asks one question per license, like the real one, and only writes the
 * license if all are accepted. `head -c` reads one block per question, like a buffered reader.
 */
function fakeSdkmanager(licenses: number): string {
  const file = join(dir, `sdkmanager-${licenses}`)
  writeFileSync(
    file,
    `#!/bin/sh
home="\${1#--sdk_root=}"
i=0
while [ $i -lt ${licenses} ]; do
  echo "Accept? (y/N):"
  answer=$(head -c 512 | head -n 1)
  [ "$answer" = y ] || { echo "Licence refusée"; exit 0; }
  i=$((i + 1))
done
mkdir -p "$home/licenses" && echo "$JAVA_HOME" > "$home/licenses/android-sdk-license"
echo "All SDK package licenses accepted"
`,
  )
  chmodSync(file, 0o755)
  return file
}

describe('acceptLicenses', () => {
  it('répond « y » à chaque licence, même lue bloc par bloc', async () => {
    const home = join(dir, 'sdk')
    await acceptLicenses(fakeSdkmanager(7), home, '/jdk')
    expect(readFileSync(join(home, 'licenses', 'android-sdk-license'), 'utf8')).toBe('/jdk\n')
  })

  it('échoue avec la sortie de sdkmanager si la licence n’est pas écrite', async () => {
    const refusing = join(dir, 'refus')
    writeFileSync(refusing, '#!/bin/sh\necho "Licence refusée" >&2\n')
    chmodSync(refusing, 0o755)
    await expect(acceptLicenses(refusing, join(dir, 'vide'), '/jdk')).rejects.toThrow(
      'Licence refusée',
    )
  })
})
