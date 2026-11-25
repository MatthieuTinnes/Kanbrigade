import { z } from 'zod'
import { TicketId } from './ticket.js'
import { ErrorInfo } from './errors.js'

/**
 * How a project's app runs for a preview. `auto`: detected from the repository's files when the
 * preview starts; `static`: files served by Kanbrigade; `command`: only the project's commands.
 */
export const PreviewType = z.enum(['auto', 'static', 'node', 'python', 'php', 'command'])
export type PreviewType = z.infer<typeof PreviewType>

/** Type a preview actually runs with, once `auto` is resolved. */
export const ResolvedPreviewType = PreviewType.exclude(['auto'])
export type ResolvedPreviewType = z.infer<typeof ResolvedPreviewType>

/** Folder relative to the repository root, that cannot leave it. */
export const RepoPath = z
  .string()
  .trim()
  .refine(
    (path) => !path.startsWith('/') && !path.split(/[\\/]/).includes('..'),
    'previewPathInvalid',
  )

/**
 * File a preview writes in the ticket's worktree before its commands (`.env`…), kept out of git.
 * Its path is relative to the repository root, not to the app folder; its content is a secret,
 * masked by the API.
 */
export const PreviewFile = z.object({
  path: RepoPath.refine(
    (path) => path !== '' && !/[\\/]$/.test(path),
    'previewFilePathExpected',
  ).refine((path) => !path.split(/[\\/]/).includes('.git'), 'previewFileInGit'),
  content: z.string().max(100_000),
})
export type PreviewFile = z.infer<typeof PreviewFile>

/** Preview of a project's tickets in the server's browser. Empty fields: the type's defaults. */
export const ProjectPreview = z.object({
  type: PreviewType,
  /** App folder in the repository; empty: the root. */
  root: RepoPath,
  /** Run before `command`, at every start (`pnpm install`, `pip install -r requirements.txt`…). */
  install: z.string(),
  /** Starts the app's server; `$PORT` holds the port Kanbrigade picked. */
  command: z.string(),
  /** Port the app listens on; 0: `$PORT`, or the first local URL the server prints. */
  port: z.number().int().min(0).max(65535),
  /**
   * Files written in the ticket's worktree at every start, before `install`, never over a file
   * already there.
   */
  files: z
    .array(PreviewFile)
    .max(50)
    .default([])
    .refine(
      (files) => new Set(files.map((file) => file.path)).size === files.length,
      'previewFilesDuplicate',
    ),
})
export type ProjectPreview = z.infer<typeof ProjectPreview>

export const DEFAULT_PROJECT_PREVIEW: ProjectPreview = {
  type: 'auto',
  root: '',
  install: '',
  command: '',
  port: 0,
  files: [],
}

export const PreviewStatus = z.enum(['installing', 'starting', 'running', 'stopped', 'error'])
export type PreviewStatus = z.infer<typeof PreviewStatus>

/** A ticket's app running on the server, from its worktree. */
export const Preview = z.object({
  projectId: z.string(),
  ticketId: TicketId,
  status: PreviewStatus,
  type: ResolvedPreviewType.optional(),
  /** Address of the app on the server, opened by the server's browser. */
  url: z.string().optional(),
  error: ErrorInfo.optional(),
  startedAt: z.string().optional(),
})
export type Preview = z.infer<typeof Preview>

/** Close codes of the preview viewer's WebSocket. */
export const PREVIEW_CLOSE_CODES = {
  /** The preview stopped, or the browser did. */
  closed: 4000,
  /** Another tab opened the preview: the screen is shown there. */
  takenOver: 4001,
  notFound: 4404,
} as const

export const ConsoleLevel = z.enum(['debug', 'info', 'log', 'warning', 'error'])
export type ConsoleLevel = z.infer<typeof ConsoleLevel>

/** Page shown by the server's browser. */
export const PreviewPage = z.object({
  url: z.string(),
  title: z.string(),
  canGoBack: z.boolean(),
  canGoForward: z.boolean(),
})
export type PreviewPage = z.infer<typeof PreviewPage>

/**
 * Text messages of the preview viewer's WebSocket (`/ws/previews/<project>/<ticket>`). The
 * browser's screen comes as binary messages, one JPEG image each.
 */
export const PreviewServerMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('preview'), preview: Preview }),
  /** Output of the install and server commands. */
  z.object({ type: z.literal('log'), text: z.string() }),
  z.object({ type: z.literal('console'), level: ConsoleLevel, text: z.string() }),
  z.object({ type: z.literal('page'), page: PreviewPage }),
  /** A request of the viewer failed (address refused…). */
  z.object({ type: z.literal('error'), error: ErrorInfo }),
  /** The server's browser could not open the app: shown until the viewer tries again. */
  z.object({ type: z.literal('unavailable'), error: ErrorInfo }),
])
export type PreviewServerMessage = z.infer<typeof PreviewServerMessage>

/** Bit field of the CDP input events: Alt 1, Ctrl 2, Meta 4, Shift 8. */
const Modifiers = z.number().int().min(0).max(15)
const Coordinate = z.number().min(0).max(10_000)

export const PreviewClientMessage = z.discriminatedUnion('type', [
  /** Size of the screen in CSS pixels; `mobile`: phone emulation, with touch events. */
  z.object({
    type: z.literal('viewport'),
    width: z.number().int().min(200).max(4000),
    height: z.number().int().min(200).max(4000),
    deviceScaleFactor: z.number().min(1).max(3),
    mobile: z.boolean(),
  }),
  z.object({
    type: z.literal('mouse'),
    action: z.enum(['down', 'up', 'move']),
    x: Coordinate,
    y: Coordinate,
    button: z.enum(['none', 'left', 'middle', 'right']),
    /** Pressed buttons: left 1, right 2, middle 4. */
    buttons: z.number().int().min(0).max(7),
    clickCount: z.number().int().min(0).max(3),
    modifiers: Modifiers,
  }),
  z.object({
    type: z.literal('wheel'),
    x: Coordinate,
    y: Coordinate,
    deltaX: z.number(),
    deltaY: z.number(),
    modifiers: Modifiers,
  }),
  /** `points`: the touches still on the screen after the event (none after the last `end`). */
  z.object({
    type: z.literal('touch'),
    action: z.enum(['start', 'move', 'end', 'cancel']),
    points: z.array(z.object({ id: z.number().int(), x: Coordinate, y: Coordinate })).max(10),
    modifiers: Modifiers,
  }),
  z.object({
    type: z.literal('key'),
    action: z.enum(['down', 'up']),
    key: z.string().max(32),
    code: z.string().max(32),
    keyCode: z.number().int().min(0).max(255),
    /** Character typed by the key, if any (`\r` for Enter). */
    text: z.string().max(4).optional(),
    modifiers: Modifiers,
  }),
  /** Text typed with a phone's keyboard or pasted. */
  z.object({ type: z.literal('text'), text: z.string().max(10_000) }),
  /** Absolute URL, or a path on the app. */
  z.object({ type: z.literal('navigate'), url: z.string().max(2048) }),
  z.object({ type: z.literal('reload') }),
  z.object({ type: z.literal('back') }),
  z.object({ type: z.literal('forward') }),
])
export type PreviewClientMessage = z.infer<typeof PreviewClientMessage>
