import type {
  ConsoleLevel,
  PreviewClientMessage,
  PreviewPage,
  PreviewServerMessage,
} from '@kanbrigade/shared'
import type { CdpSession } from './cdp.js'
import { isAllowedRequest } from './navigation.js'

/** Who watches a tab: the WebSocket of the preview page. */
export interface TabViewer {
  /** Sends a JPEG image of the screen; resolves once it is on its way. */
  frame(jpeg: Buffer): Promise<void>
  send(message: PreviewServerMessage): void
  /** The tab closed, or another viewer took it over (`takenOver`). */
  close(reason: string, takenOver?: boolean): void
}

type Viewport = Extract<PreviewClientMessage, { type: 'viewport' }>

const CONSOLE_BACKLOG = 300
const JPEG_QUALITY = 70

/**
 * Requests checked against `isAllowedRequest`: pages, and those a script sends. Scripts, styles
 * and images go through without the round trip: a dev server serves hundreds of modules.
 */
const CHECKED_REQUESTS = ['Document', 'XHR', 'Fetch', 'EventSource', 'Ping']

/** The viewer shows one tab: popups and `target="_blank"` links open in it. */
const SAME_TAB_SCRIPT = `
window.open = function (url) { if (url) location.assign(url); return window };
document.addEventListener('click', function (event) {
  var link = event.target instanceof Element && event.target.closest('a[target]');
  if (link && link.target !== '_self') link.target = '_self';
}, true);
`

const LOG_LEVELS: Record<string, ConsoleLevel> = {
  verbose: 'debug',
  debug: 'debug',
  info: 'info',
  warning: 'warning',
  error: 'error',
  assert: 'error',
}

/** Remote object of a console call or an exception, as text. */
interface RemoteObject {
  type: string
  value?: unknown
  description?: string
  unserializableValue?: string
}

/**
 * A preview's tab in the server's browser: its screen goes to one viewer at a time as a
 * screencast of JPEG images, and the viewer's input comes back as CDP input events.
 */
export class BrowserTab {
  #viewer?: TabViewer
  readonly #console: { level: ConsoleLevel; text: string }[] = []
  #page: PreviewPage = { url: 'about:blank', title: '', canGoBack: false, canGoForward: false }
  #viewport?: Viewport
  #screencast = false
  #closed = false
  /** Opened with the first viewport: the page loads at the viewer's size and user agent. */
  #pendingUrl?: string
  readonly #stopListening: () => void

  constructor(
    private readonly session: CdpSession,
    private readonly options: {
      serverPort: number
      userAgents: { desktop: string; mobile: string }
      onClose: () => Promise<void>
    },
  ) {
    this.#stopListening = session.on((method, params) => this.#event(method, params))
  }

  async init(url: string) {
    await Promise.all([
      this.session.send('Page.enable'),
      this.session.send('Runtime.enable'),
      this.session.send('Log.enable'),
      this.session.send('Page.addScriptToEvaluateOnNewDocument', { source: SAME_TAB_SCRIPT }),
      this.session.send('Emulation.setUserAgentOverride', {
        userAgent: this.options.userAgents.desktop,
      }),
      this.session.send('Fetch.enable', {
        patterns: CHECKED_REQUESTS.map((resourceType) => ({ urlPattern: '*', resourceType })),
      }),
    ])
    this.#pendingUrl = url
  }

  get page(): PreviewPage {
    return this.#page
  }

  /** Shows the tab to this viewer, which takes it over from the previous one. */
  attach(viewer: TabViewer) {
    const previous = this.#viewer
    this.#viewer = viewer
    if (previous !== viewer) previous?.close('Preview opened in another tab', true)
    viewer.send({ type: 'page', page: this.#page })
    for (const entry of this.#console) viewer.send({ type: 'console', ...entry })
  }

  detach(viewer: TabViewer) {
    if (this.#viewer !== viewer) return
    this.#viewer = undefined
    if (this.#screencast && !this.#closed) {
      this.#screencast = false
      void this.session.send('Page.stopScreencast').catch(() => {})
    }
  }

  /** The browser is gone: closes the viewer, without sending anything more. */
  detached(reason: string) {
    if (this.#closed) return
    this.#closed = true
    this.#stopListening()
    this.#viewer?.close(reason)
    this.#viewer = undefined
  }

  async close() {
    if (this.#closed) return
    this.detached('Preview stopped')
    await this.options.onClose()
  }

  /** Input and commands of the viewer. */
  async handle(message: PreviewClientMessage): Promise<void> {
    if (this.#closed) return
    const send = (method: string, params: object = {}) => this.session.send(method, params)
    switch (message.type) {
      case 'viewport':
        return this.#setViewport(message)
      case 'mouse':
        await send('Input.dispatchMouseEvent', {
          type: { down: 'mousePressed', up: 'mouseReleased', move: 'mouseMoved' }[message.action],
          x: message.x,
          y: message.y,
          button: message.button,
          buttons: message.buttons,
          clickCount: message.clickCount,
          modifiers: message.modifiers,
        })
        return
      case 'wheel':
        await send('Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          x: message.x,
          y: message.y,
          deltaX: message.deltaX,
          deltaY: message.deltaY,
          modifiers: message.modifiers,
        })
        return
      case 'touch':
        await send('Input.dispatchTouchEvent', {
          type: {
            start: 'touchStart',
            move: 'touchMove',
            end: 'touchEnd',
            cancel: 'touchCancel',
          }[message.action],
          touchPoints: message.points,
          modifiers: message.modifiers,
        })
        return
      case 'key':
        await send('Input.dispatchKeyEvent', {
          // `keyDown` types its text; `rawKeyDown` is for the keys without text (arrows…).
          type: message.action === 'up' ? 'keyUp' : message.text ? 'keyDown' : 'rawKeyDown',
          key: message.key,
          code: message.code,
          windowsVirtualKeyCode: message.keyCode,
          nativeVirtualKeyCode: message.keyCode,
          text: message.text,
          unmodifiedText: message.text,
          modifiers: message.modifiers,
        })
        return
      case 'text':
        await send('Input.insertText', { text: message.text })
        return
      case 'navigate':
        return this.#navigate(message.url)
      case 'reload':
        await send('Page.reload')
        return
      case 'back':
      case 'forward':
        return this.#history(message.type === 'back' ? -1 : 1)
    }
  }

  async #navigate(input: string) {
    let url: string
    try {
      url = new URL(input.trim(), this.#page.url).href
    } catch {
      this.#viewer?.send({
        type: 'error',
        error: { code: 'browserAddressInvalid', params: { address: input } },
      })
      return
    }
    if (!isAllowedRequest(url, this.options.serverPort)) {
      this.#viewer?.send({
        type: 'error',
        error: { code: 'browserAddressForbidden', params: { url } },
      })
      return
    }
    await this.session.send('Page.navigate', { url })
  }

  async #history(offset: number) {
    const { currentIndex, entries } = await this.session.send<{
      currentIndex: number
      entries: { id: number }[]
    }>('Page.getNavigationHistory')
    const entry = entries[currentIndex + offset]
    if (entry) await this.session.send('Page.navigateToHistoryEntry', { entryId: entry.id })
  }

  async #setViewport(viewport: Viewport) {
    const switched = this.#viewport !== undefined && this.#viewport.mobile !== viewport.mobile
    this.#viewport = viewport
    const { width, height, deviceScaleFactor, mobile } = viewport
    await Promise.all([
      this.session.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor,
        mobile,
        screenWidth: width,
        screenHeight: height,
      }),
      this.session.send(
        'Emulation.setTouchEmulationEnabled',
        mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false },
      ),
      this.session.send('Emulation.setUserAgentOverride', {
        userAgent: mobile ? this.options.userAgents.mobile : this.options.userAgents.desktop,
      }),
    ])
    if (this.#screencast) await this.session.send('Page.stopScreencast').catch(() => {})
    this.#screencast = false
    await this.#startScreencast({
      format: 'jpeg',
      quality: JPEG_QUALITY,
      maxWidth: Math.round(width * deviceScaleFactor),
      maxHeight: Math.round(height * deviceScaleFactor),
    })
    // The screencast sends an image when the page repaints: a still page would stay blank.
    const shot = await this.session.send<{ data: string }>('Page.captureScreenshot', {
      format: 'jpeg',
      quality: JPEG_QUALITY,
      optimizeForSpeed: true,
    })
    await this.#viewer?.frame(Buffer.from(shot.data, 'base64'))

    // Sites read the user agent and the touch support when they load. Last: the page is not
    // attached while it navigates, and the screencast would fail to start.
    if (this.#pendingUrl) {
      const url = this.#pendingUrl
      this.#pendingUrl = undefined
      await this.session.send('Page.navigate', { url })
    } else if (switched) {
      await this.session.send('Page.reload')
    }
  }

  /** While the page navigates, it is not attached: tries again for a few seconds. */
  async #startScreencast(params: object) {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.session.send('Page.startScreencast', params)
        this.#screencast = true
        return
      } catch (error) {
        if (attempt >= 10 || this.#closed) throw error
        await new Promise((resolve) => setTimeout(resolve, 300))
      }
    }
  }

  #event(method: string, params: Record<string, unknown>) {
    switch (method) {
      case 'Page.screencastFrame': {
        const ack = () =>
          this.session
            .send('Page.screencastFrameAck', { sessionId: params.sessionId })
            .catch(() => {})
        // Acknowledged once sent: Chrome waits for it before the next image, which keeps a
        // slow connection from queueing images.
        const sent = this.#viewer?.frame(Buffer.from(params.data as string, 'base64'))
        void (sent ?? Promise.resolve()).catch(() => {}).then(ack)
        return
      }
      case 'Fetch.requestPaused': {
        const { requestId, request } = params as { requestId: string; request: { url: string } }
        if (isAllowedRequest(request.url, this.options.serverPort)) {
          void this.session.send('Fetch.continueRequest', { requestId }).catch(() => {})
        } else {
          this.#log('warning', `Request blocked by Kanbrigade (local address): ${request.url}`)
          void this.session
            .send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
            .catch(() => {})
        }
        return
      }
      case 'Runtime.consoleAPICalled': {
        const { type, args } = params as { type: string; args: RemoteObject[] }
        this.#log(LOG_LEVELS[type] ?? 'log', args.map(remoteText).join(' '))
        return
      }
      case 'Runtime.exceptionThrown': {
        const { exceptionDetails } = params as {
          exceptionDetails: { text: string; exception?: RemoteObject }
        }
        const { exception, text } = exceptionDetails
        this.#log('error', exception ? remoteText(exception) : text)
        return
      }
      case 'Log.entryAdded': {
        const { entry } = params as { entry: { level: string; text: string; url?: string } }
        this.#log(
          LOG_LEVELS[entry.level] ?? 'log',
          entry.url ? `${entry.text} (${entry.url})` : entry.text,
        )
        return
      }
      case 'Page.javascriptDialogOpening': {
        // A dialog blocks the page until it is answered: accepted right away.
        const { type, message, defaultPrompt } = params as {
          type: string
          message: string
          defaultPrompt?: string
        }
        this.#log('info', `${type} : ${message}`)
        void this.session
          .send('Page.handleJavaScriptDialog', { accept: true, promptText: defaultPrompt ?? '' })
          .catch(() => {})
        return
      }
      case 'Inspector.targetCrashed':
        this.#log('error', 'The page crashed: reload it')
        return
      case 'Page.frameNavigated':
        if ((params.frame as { parentId?: string }).parentId) return
        void this.#refreshPage()
        return
      case 'Page.navigatedWithinDocument':
      case 'Page.domContentEventFired':
      case 'Page.loadEventFired':
        void this.#refreshPage()
        return
    }
  }

  async #refreshPage() {
    const history = await this.session
      .send<{ currentIndex: number; entries: { url: string; title: string }[] }>(
        'Page.getNavigationHistory',
      )
      .catch(() => undefined)
    const entry = history?.entries[history.currentIndex]
    if (!history || !entry) return
    this.#page = {
      url: entry.url,
      title: entry.title,
      canGoBack: history.currentIndex > 0,
      canGoForward: history.currentIndex < history.entries.length - 1,
    }
    this.#viewer?.send({ type: 'page', page: this.#page })
  }

  #log(level: ConsoleLevel, text: string) {
    const entry = { level, text: text.slice(0, 4000) }
    this.#console.push(entry)
    if (this.#console.length > CONSOLE_BACKLOG) this.#console.shift()
    this.#viewer?.send({ type: 'console', ...entry })
  }
}

function remoteText(object: RemoteObject): string {
  if (object.type === 'string') return String(object.value)
  if (object.unserializableValue) return object.unserializableValue
  if (object.value !== undefined) return JSON.stringify(object.value)
  return object.description ?? object.type
}
