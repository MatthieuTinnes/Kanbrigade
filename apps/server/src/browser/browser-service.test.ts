import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { PreviewServerMessage } from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BrowserService } from './browser-service.js'
import type { TabViewer } from './browser-tab.js'

// Needs a Chrome: CHROME_PATH=/path/to/chrome-headless-shell pnpm test
const chrome = process.env.CHROME_PATH
const log = { info() {}, warn() {} } as unknown as FastifyBaseLogger

const PAGE = `<!doctype html><title>Compteur</title>
<button id="b" style="position:absolute;left:0;top:0;width:200px;height:100px">+1</button>
<input id="i" style="position:absolute;left:0;top:150px">
<script>
console.log('taille', innerWidth + 'x' + innerHeight, navigator.userAgent.includes('Mobile'))
let n = 0
b.onclick = () => console.log('clic', ++n)
i.oninput = () => console.log('saisie', i.value)
fetch('http://localhost:' + location.hash.slice(1) + '/api/settings').catch(() => console.log('bloquée'))
</script>`

describe.skipIf(!chrome)('BrowserService', () => {
  let server: Server
  let url: string
  const browser = new BrowserService(async () => chrome!, 3999, log)

  beforeAll(async () => {
    server = createServer((_, response) => response.end(PAGE))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    url = `http://localhost:${(server.address() as AddressInfo).port}/#3999`
  })
  afterAll(async () => {
    await browser.shutdown()
    server.close()
  })

  it('streams the page, relays its console and replays the viewer’s input', async () => {
    const messages: PreviewServerMessage[] = []
    const frames: Buffer[] = []
    const viewer: TabViewer = {
      frame: async (jpeg) => void frames.push(jpeg),
      send: (message) => messages.push(message),
      close: () => {},
    }
    const consoleText = () =>
      messages.flatMap((m) => (m.type === 'console' ? [m.text] : [])).join('\n')
    const until = async (check: () => boolean) => {
      for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 50))
      expect(check()).toBe(true)
    }

    const tab = await browser.openTab(url)
    tab.attach(viewer)
    await tab.handle({
      type: 'viewport',
      width: 400,
      height: 300,
      deviceScaleFactor: 1,
      mobile: false,
    })
    await until(() => frames.length > 0)
    expect(frames[0]!.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]))
    await until(() => messages.some((m) => m.type === 'page' && m.page.title === 'Compteur'))
    // Loaded at the viewer's size, not the browser's default one.
    await until(() => consoleText().includes('taille 400x300 false'))

    // The page's request to Kanbrigade's port is refused.
    await until(() => consoleText().includes('bloquée'))
    expect(consoleText()).toContain('Requête bloquée par Kanbrigade')

    for (const action of ['down', 'up'] as const) {
      await tab.handle({
        type: 'mouse',
        action,
        x: 50,
        y: 50,
        button: 'left',
        buttons: action === 'down' ? 1 : 0,
        clickCount: 1,
        modifiers: 0,
      })
    }
    await until(() => consoleText().includes('clic 1'))

    await tab.handle({
      type: 'mouse',
      action: 'down',
      x: 20,
      y: 160,
      button: 'left',
      buttons: 1,
      clickCount: 1,
      modifiers: 0,
    })
    await tab.handle({
      type: 'mouse',
      action: 'up',
      x: 20,
      y: 160,
      button: 'left',
      buttons: 0,
      clickCount: 1,
      modifiers: 0,
    })
    await tab.handle({
      type: 'key',
      action: 'down',
      key: 'a',
      code: 'KeyA',
      keyCode: 65,
      text: 'a',
      modifiers: 0,
    })
    await tab.handle({
      type: 'key',
      action: 'up',
      key: 'a',
      code: 'KeyA',
      keyCode: 65,
      modifiers: 0,
    })
    await tab.handle({ type: 'text', text: 'bc' })
    await until(() => consoleText().includes('saisie abc'))

    await tab.handle({ type: 'navigate', url: 'http://localhost:3999/api/settings' })
    await until(() => messages.some((m) => m.type === 'error'))
    await tab.close()
  }, 30_000)
})
