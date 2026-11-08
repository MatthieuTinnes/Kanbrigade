import { describe, expect, it } from 'vitest'
import { checksumOf } from './upstream.js'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)

describe('checksumOf', () => {
  it('finds the file’s checksum, whatever the name’s prefix', () => {
    const list = [
      `${A}  ./mise-v2026.11.4-linux-arm64`,
      `${B}  ./mise-v2026.11.4-linux-x64`,
      `${A} *gh_2.103.3_linux_amd64.tar.gz`,
      `${B}  glab_1.128.0_linux_amd64.tar.gz`,
      '',
    ].join('\n')
    expect(checksumOf(list, 'mise-v2026.11.4-linux-x64')).toBe(B)
    expect(checksumOf(list, 'gh_2.103.3_linux_amd64.tar.gz')).toBe(A)
    expect(checksumOf(list, 'glab_1.128.0_linux_amd64.tar.gz')).toBe(B)
  })

  it('refuses a missing file or a checksum that is not SHA-256', () => {
    expect(() => checksumOf(`${A}  other.tar.gz`, 'gh.tar.gz')).toThrow('No SHA-256 checksum')
    expect(() => checksumOf('abc123  gh.tar.gz', 'gh.tar.gz')).toThrow('No SHA-256 checksum')
  })
})
