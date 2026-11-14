import matter from 'gray-matter'

const refuse = (): never => {
  throw new Error('JavaScript front matter is not allowed')
}

/**
 * gray-matter runs a `---js` front matter through `eval`: tickets and skills come from
 * repositories and archives, so that engine is refused. Passing options also keeps gray-matter
 * from caching the result, a failed parse included.
 */
const OPTIONS = { engines: { javascript: refuse, js: refuse } }

/** YAML (or JSON) front matter of a markdown file, and the content after it. */
export function parseFrontmatter(text: string): { data: Record<string, unknown>; content: string } {
  const { data, content } = matter(text, OPTIONS)
  return { data, content }
}
