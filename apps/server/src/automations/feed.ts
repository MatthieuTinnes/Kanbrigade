import { isCDATA, isTag, isText, type ChildNode, type Element } from 'domhandler'
import { DomUtils, parseDocument } from 'htmlparser2'
import { HttpError } from '../lib/http-error.js'

/** Short: the other automations of the project wait for the answer. */
const TIMEOUT_MS = 10_000
const MAX_MB = 5
/** An agent reads no more of it; the event is kept with its execution and the journal. */
const MAX_TEXT = 20_000
const MAX_TITLE = 300

/** An article, whatever the format of its feed. */
export interface FeedArticle {
  /** Identifies the article in its feed. */
  id: string
  title: string
  /** Its content, or its summary, without the HTML. */
  text: string
  url?: string
  author?: string
  publishedAt?: Date
}

/**
 * Reads the articles of an RSS or Atom feed, in its order. Private addresses are accepted, like
 * those of the notification webhooks: a self-hosted reader is often on the server's own network.
 */
export async function readFeed(address: string): Promise<FeedArticle[]> {
  const url = new URL(address)
  const headers: Record<string, string> = {
    accept: 'application/atom+xml, application/rss+xml, application/xml;q=0.9, */*;q=0.8',
    'user-agent': 'Kanbrigade',
  }
  // `fetch` refuses an address with an account, and quotes it whole in its error.
  if (url.username || url.password) {
    const account = `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`
    headers.authorization = `Basic ${Buffer.from(account).toString('base64')}`
    url.username = ''
    url.password = ''
  }
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!response.ok) {
      await response.body?.cancel()
      throw new HttpError(502, 'feedRefused', { status: response.status })
    }
    const body = await limitedBody(response)
    const xml = decode(body, response.headers.get('content-type') ?? '')
    return parseFeed(xml, response.url || url.href)
  } catch (error) {
    if (error instanceof HttpError) throw error
    const { message, cause } = error as Error
    throw new HttpError(502, 'feedUnreachable', {
      // `fetch failed` says nothing, its cause does; without a message, it has a code.
      detail:
        (cause as Error | undefined)?.message || (cause as { code?: string })?.code || message,
    })
  }
}

async function limitedBody(response: Response): Promise<Buffer> {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body ?? []) {
    size += chunk.length
    // Leaving the loop closes the connection.
    if (size > MAX_MB * 1024 * 1024) throw new HttpError(502, 'feedTooLarge', { max: MAX_MB })
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

/** The charset is in the header, else in the XML declaration, else UTF-8. */
function decode(body: Buffer, contentType: string): string {
  const declaration = body.subarray(0, 200).toString('latin1')
  const charset =
    /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ??
    /<\?xml[^>]*\sencoding=["']([\w-]+)/i.exec(declaration)?.[1]
  try {
    return new TextDecoder(charset).decode(body)
  } catch {
    return new TextDecoder().decode(body)
  }
}

/** `base`: address of the feed, which the relative links start from. */
export function parseFeed(xml: string, base: string): FeedArticle[] {
  const roots = elements(parseDocument(xml, { xmlMode: true }).children)
  const root = roots.find(({ name }) => ['rss', 'rdf:RDF', 'feed'].includes(name))
  if (!root) throw new HttpError(502, 'feedInvalid')
  if (root.name === 'feed') {
    return all(root, 'entry').flatMap((entry) => article(entry, atomFields(entry), base))
  }
  // RSS 1.0 has its articles next to the channel, RSS 2.0 in it.
  const channel = root.name === 'rss' ? child(root, 'channel') : root
  if (!channel) throw new HttpError(502, 'feedInvalid')
  return all(channel, 'item').flatMap((item) => article(item, rssFields(item), base))
}

interface Fields {
  id?: string
  link?: string
  text: string
  author?: string
  date?: string
}

function rssFields(item: Element): Fields {
  const guid = child(item, 'guid')
  const id = value(guid)
  const permalink = guid?.attribs.isPermaLink !== 'false' && id && /^https?:/.test(id)
  return {
    id: id || item.attribs['rdf:about'],
    link: value(child(item, 'link')) || (permalink ? id : undefined),
    text: htmlText(value(child(item, 'content:encoded')) || value(child(item, 'description'))),
    // RSS writes `mail (name)`.
    author:
      value(child(item, 'dc:creator')) ||
      value(child(item, 'author')).replace(/^\S+@\S+\s*\((.+)\)$/, '$1'),
    date: value(child(item, 'pubDate')) || value(child(item, 'dc:date')),
  }
}

function atomFields(entry: Element): Fields {
  const links = all(entry, 'link')
  const link = links.find(({ attribs }) => (attribs.rel ?? 'alternate') === 'alternate')
  const author = child(entry, 'author')
  return {
    id: value(child(entry, 'id')),
    link: link?.attribs.href,
    text: atomText(child(entry, 'content')) || atomText(child(entry, 'summary')),
    author: author && value(child(author, 'name')),
    date: value(child(entry, 'published')) || value(child(entry, 'updated')),
  }
}

/** None for an item nothing identifies. */
function article(item: Element, fields: Fields, base: string): FeedArticle[] {
  const heading = child(item, 'title')
  const title = item.name === 'entry' ? atomText(heading) : htmlText(value(heading))
  const url = webAddress(fields.link, base)
  const id = fields.id || url || title
  if (!id) return []
  const date = new Date(fields.date ?? '')
  return [
    {
      id,
      title: oneLine(title || fields.text.split('\n')[0]! || url || id).slice(0, MAX_TITLE),
      text: fields.text.slice(0, MAX_TEXT),
      url,
      author: oneLine(fields.author ?? '').slice(0, MAX_TITLE) || undefined,
      publishedAt: Number.isNaN(date.getTime()) ? undefined : date,
    },
  ]
}

/** The link is opened from the interface: nothing but a page of the web. */
function webAddress(link: string | undefined, base: string): string | undefined {
  const url = link ? URL.parse(link, base) : null
  return url && /^https?:$/.test(url.protocol) ? url.href : undefined
}

// ── XML ────────────────────────────────────────────────────────────────────

const elements = (nodes: ChildNode[]) => nodes.filter(isTag)
const all = (parent: Element, name: string) =>
  elements(parent.children).filter((element) => element.name === name)
const child = (parent: Element, name: string) => all(parent, name)[0]
const value = (element: Element | undefined) =>
  element ? DomUtils.textContent(element).trim() : ''
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** Atom says what its texts are written in. */
function atomText(element: Element | undefined): string {
  if (!element) return ''
  if (element.attribs.type === 'xhtml') return tidy(plain(element.children))
  return element.attribs.type === 'html' ? htmlText(value(element)) : tidy(value(element))
}

// ── HTML ───────────────────────────────────────────────────────────────────

const HIDDEN = new Set(['script', 'style', 'template', 'noscript', 'iframe', 'svg'])
const BLOCKS = new Set([
  ...['p', 'div', 'section', 'article', 'header', 'footer', 'blockquote', 'pre', 'figure', 'hr'],
  ...['ul', 'ol', 'table', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
])

const htmlText = (html: string) => tidy(plain(parseDocument(html).children))

/** What the nodes show, a paragraph per block. */
function plain(nodes: ChildNode[], raw = false): string {
  return nodes
    .map((node) => {
      if (isText(node)) return raw ? node.data : node.data.replace(/\s+/g, ' ')
      if (isCDATA(node)) return plain(node.children, raw)
      if (!isTag(node) || HIDDEN.has(node.name)) return ''
      if (node.name === 'br') return '\n'
      const inside = plain(node.children, raw || node.name === 'pre')
      if (node.name === 'li') return `\n- ${inside.trim()}`
      if (node.name === 'tr') return `\n${inside}`
      if (node.name === 'td' || node.name === 'th') return `${inside} `
      return BLOCKS.has(node.name) ? `\n\n${inside}\n\n` : inside
    })
    .join('')
}

const tidy = (text: string) =>
  text
    .replace(/[^\S\n]+$/gm, '')
    // Left by the line break of the source after a `<br>`.
    .replace(/^ (?=\S)/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
