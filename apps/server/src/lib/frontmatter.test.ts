import { afterEach, describe, expect, it } from 'vitest'
import { parseFrontmatter } from './frontmatter.js'

const probe = globalThis as { __frontmatterProbe?: number }

afterEach(() => {
  delete probe.__frontmatterProbe
})

describe('parseFrontmatter', () => {
  it('reads a YAML front matter', () => {
    expect(parseFrontmatter('---\nid: 1\ntitle: Login\n---\nBody\n')).toEqual({
      data: { id: 1, title: 'Login' },
      content: 'Body\n',
    })
  })

  it.each(['js', 'JS', 'javascript'])('refuses a ---%s front matter without running it', (lang) => {
    const text = `---${lang}\n{ title: (globalThis.__frontmatterProbe = 1, 'x') }\n---\nBody\n`
    expect(() => parseFrontmatter(text)).toThrow('not allowed')
    expect(probe.__frontmatterProbe).toBeUndefined()
  })
})
