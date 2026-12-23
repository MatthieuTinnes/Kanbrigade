import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { HttpError } from '../lib/http-error.js'
import { parseFeed, readFeed } from './feed.js'

const BASE = 'https://blog.example/news/feed.xml'

describe('parseFeed', () => {
  it('reads RSS 2.0, with the whole article rather than its summary', () => {
    const [first, second] = parseFeed(
      `<?xml version="1.0"?>
      <rss version="2.0" xmlns:content="c" xmlns:dc="d" xmlns:media="m"><channel>
        <title>Blog</title>
        <item>
          <title><![CDATA[Vue 4 & Vite]]></title>
          <media:title>A picture</media:title>
          <link>/vue-4</link>
          <guid isPermaLink="false">42</guid>
          <pubDate>Tue, 22 Dec 2026 10:00:00 +0200</pubDate>
          <dc:creator>Alice</dc:creator>
          <description>Summary</description>
          <content:encoded><![CDATA[<p>It is <b>out</b>&nbsp;now.</p><script>alert(1)</script>
            <ul><li>Fast</li><li>Small</li></ul><pre>a
  b</pre>]]></content:encoded>
        </item>
        <item>
          <description>&lt;p&gt;Fish &amp;amp; chips&lt;br&gt;
 Today&lt;/p&gt;</description>
          <guid>https://blog.example/fish</guid>
          <author>bob@blog.example (Bob)</author>
          <pubDate>someday</pubDate>
        </item>
        <item><category>Nothing says which article it is</category></item>
      </channel></rss>`,
      BASE,
    )
    expect(first).toEqual({
      id: '42',
      title: 'Vue 4 & Vite',
      text: 'It is out now.\n\n- Fast\n- Small\n\na\n  b',
      url: 'https://blog.example/vue-4',
      author: 'Alice',
      publishedAt: new Date('2026-12-22T08:00:00Z'),
    })
    expect(second).toEqual({
      id: 'https://blog.example/fish',
      title: 'Fish & chips',
      text: 'Fish & chips\nToday',
      url: 'https://blog.example/fish',
      author: 'Bob',
      publishedAt: undefined,
    })
  })

  it('reads Atom, whatever its texts are written in', () => {
    const articles = parseFeed(
      `<feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <id>tag:1</id>
          <title type="html">v1.2 &amp;amp; more</title>
          <link rel="self" href="https://api.example/1"/>
          <link rel="alternate" href="https://forge.example/v1.2"/>
          <author><name>carol</name></author>
          <updated>2026-12-20T08:00:00Z</updated>
          <content type="html">&lt;h2&gt;Fixes&lt;/h2&gt;&lt;p&gt;One&lt;/p&gt;</content>
        </entry>
        <entry>
          <id>tag:2</id>
          <title>List&lt;String&gt;</title>
          <published>2026-12-19T08:00:00Z</published>
          <updated>2026-12-21T08:00:00Z</updated>
          <summary type="xhtml"><div xmlns="x"><p>One <em>two</em></p><p>Three</p></div></summary>
        </entry>
      </feed>`,
      BASE,
    )
    expect(articles).toMatchObject([
      {
        id: 'tag:1',
        title: 'v1.2 & more',
        text: 'Fixes\n\nOne',
        url: 'https://forge.example/v1.2',
        author: 'carol',
        publishedAt: new Date('2026-12-20T08:00:00Z'),
      },
      {
        id: 'tag:2',
        title: 'List<String>',
        text: 'One two\n\nThree',
        url: undefined,
        publishedAt: new Date('2026-12-19T08:00:00Z'),
      },
    ])
  })

  it('reads RSS 1.0', () => {
    const [article] = parseFeed(
      `<rdf:RDF xmlns:rdf="r" xmlns:dc="d"><channel/><item rdf:about="https://a.example/1">
        <title>One</title><link>https://a.example/1</link><dc:date>2026-12-01</dc:date>
      </item></rdf:RDF>`,
      BASE,
    )
    expect(article).toMatchObject({ id: 'https://a.example/1', title: 'One' })
    expect(article!.publishedAt).toEqual(new Date('2026-12-01'))
  })

  it('only gives links to pages of the web', () => {
    const [article] = parseFeed(
      '<rss><channel><item><title>T</title><link>javascript:alert(1)</link></item></channel></rss>',
      BASE,
    )
    expect(article).toMatchObject({ id: 'T', url: undefined })
  })

  it.each(['', 'Not found', '<!doctype html><html><body>Hi</body></html>', '{"items":[]}'])(
    'refuses %j',
    (body) => {
      expect(() => parseFeed(body, BASE)).toThrow(
        expect.objectContaining({ code: 'feedInvalid' }) as Error,
      )
    },
  )
})

describe('readFeed', () => {
  let answer: RequestListener
  const site = createServer((request, response) => answer(request, response))
  let origin: string
  const failure = (address = `${origin}/feed`) =>
    readFeed(address).then(
      () => undefined,
      (error: unknown) => (error instanceof HttpError ? [error.code, error.params] : error),
    )

  beforeAll(async () => {
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve))
    origin = `http://127.0.0.1:${(site.address() as AddressInfo).port}`
  })
  afterAll(() => site.close())

  const rss = (title: string, encoding = 'utf-8') =>
    `<?xml version="1.0" encoding="${encoding}"?>` +
    `<rss><channel><item><title>${title}</title><link>a</link></item></channel></rss>`

  it('follows the redirects, which the links start from', async () => {
    answer = (request, response) => {
      if (request.url === '/feed') response.writeHead(301, { location: '/blog/feed.xml' }).end()
      else response.end(rss('Été'))
    }
    expect(await readFeed(`${origin}/feed`)).toMatchObject([
      { title: 'Été', url: `${origin}/blog/a` },
    ])
  })

  it('reads the charset of the declaration', async () => {
    answer = (_, response) => response.end(Buffer.from(rss('Été', 'ISO-8859-1'), 'latin1'))
    expect(await readFeed(`${origin}/feed`)).toMatchObject([{ title: 'Été' }])
  })

  it('sends the account of the address', async () => {
    answer = (request, response) => response.end(rss(request.headers.authorization ?? 'none'))
    const address = origin.replace('//', '//me:p%40ss@')
    const expected = `Basic ${Buffer.from('me:p@ss').toString('base64')}`
    expect(await readFeed(address)).toMatchObject([{ title: expected }])
  })

  it('says why it cannot be read', async () => {
    answer = (_, response) => response.writeHead(404).end()
    expect(await failure()).toEqual(['feedRefused', { status: 404 }])
    answer = (_, response) => response.end('<html></html>')
    expect(await failure()).toEqual(['feedInvalid', {}])
    answer = (_, response) => response.end(Buffer.alloc(6 * 1024 * 1024, ' '))
    expect(await failure()).toEqual(['feedTooLarge', { max: 5 }])
    answer = (request) => request.socket.destroy()
    expect(await failure()).toMatchObject(['feedUnreachable', {}])
  })
})
