import {
  DEV_TOOLS,
  FORGE_CLIS,
  HARNESSES,
  type DevTool,
  type ForgeCli,
  type ForgeTokenStatus,
  type Harness,
  type HarnessCheck,
  type HarnessStatus,
} from '@kanbrigade/shared'
import { t } from '@/i18n'
import {
  devToolDescription,
  devToolName,
  formatSize,
  HARNESS_STATUS_CHIPS,
  harnessStatusLabel,
} from './labels'

/** Login in a terminal on the server, shown by `TerminalLoginDialog`. */
export interface TerminalLogin {
  title: string
  hint: string
  /** WebSocket of the login terminal. */
  path: string
  /** Starts the login command; resolves to its tmux session. */
  start(): Promise<string>
  /** Checks the connection: the message to show, and whether it succeeded. */
  verify(): Promise<{ ok: boolean; message: string }>
}

/** A tool installed on demand, as `ToolInstallList` shows it. */
export interface ToolItem {
  key: string
  /** Two letters in the avatar. */
  avatar: string
  name: string
  details: string
  status: HarnessStatus
  /** Failure of the last installation or update (see `installError`). */
  error?: string
  /** Warning about the installed tool (one already on the server, older than the tested one). */
  notice?: string
  targetVersion: string
  /** Installed by Kanbrigade, older than the version it now installs. */
  updatable: boolean
  /** Installed by Kanbrigade, which can remove it. */
  removable: boolean
  chip: { label: string; class: string }
  /** Login button, once installed. */
  login?: { label: string; primary: boolean; dialog: TerminalLogin }
  /** Other actions on the installed tool, in the settings (mise: prune its tool versions). */
  actions?: { label: string; hint?: string; run: () => Promise<unknown> }[]
  /** Uninstalling asks first. */
  confirmUninstall?: { title: string; body: string }
}

/** What the harnesses, forge CLIs and dev tools report; a harness is never on the server already. */
type InstallState = Pick<DevTool, 'status' | 'version' | 'targetVersion' | 'error' | 'sizeBytes'> &
  Partial<Pick<DevTool, 'system'>>

/**
 * Compares the leading numbers of two versions (`2.1.0`, `156.0.8078.80`, `22.0 · JDK 17`);
 * undefined when either has none.
 */
export function compareVersions(a: string, b: string): number | undefined {
  const numbers = (version: string) => /\d+(?:\.\d+)*/.exec(version)?.[0].split('.').map(Number)
  const [left, right] = [numbers(a), numbers(b)]
  if (!left || !right) return undefined
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0)
    if (difference) return Math.sign(difference)
  }
  return 0
}

/**
 * Failure of the last installation. A failed update leaves the previous version ready: the
 * message says so, and the update stays on offer.
 */
export function installError(tool: { status: HarnessStatus; error?: string }): string | undefined {
  if (!tool.error) return undefined
  return tool.status === 'ready' ? t('devTools.updateFailed', { error: tool.error }) : tool.error
}

function baseItem(tool: InstallState): Omit<ToolItem, 'key' | 'avatar' | 'name' | 'details'> {
  const ready = tool.status === 'ready'
  return {
    status: tool.status,
    error: installError(tool),
    targetVersion: tool.targetVersion,
    updatable: ready && !tool.system && tool.version !== tool.targetVersion,
    removable: ready && !tool.system,
    notice: outdatedSystem(tool)
      ? t('devTools.olderOnServer', { version: tool.targetVersion })
      : undefined,
    chip: { label: harnessStatusLabel(tool.status), class: HARNESS_STATUS_CHIPS[tool.status] },
  }
}

/** On the server outside Kanbrigade, older than the version Kanbrigade installs and is tested with. */
function outdatedSystem(tool: InstallState): boolean {
  if (tool.status !== 'ready' || !tool.system || !tool.version) return false
  return (compareVersions(tool.version, tool.targetVersion) ?? 0) < 0
}

/** `gh v2.1.0 (already on the server) · 52 MB`, or the version to install. */
function versionText(tool: InstallState, command?: string): string {
  const prefix = command ? `${command} ` : ''
  if (tool.status !== 'ready') return `${prefix}v${tool.targetVersion}`
  const origin = tool.system ? ` (${t('devTools.system')})` : ''
  const size = tool.sizeBytes ? ` · ${formatSize(tool.sizeBytes)}` : ''
  return `${prefix}v${tool.version ?? '?'}${origin}${size}`
}

export function devToolItem(tool: DevTool): ToolItem {
  const { command } = DEV_TOOLS[tool.id]
  return {
    ...baseItem(tool),
    key: tool.id,
    avatar: command.slice(0, 2),
    name: devToolName(tool.id),
    details: `${versionText(tool, command)} · ${devToolDescription(tool.id)}`,
  }
}

/** `gh` or `glab`, with its connection to the forge once installed. */
export function forgeCliItem(
  cli: ForgeCli,
  token: ForgeTokenStatus | undefined,
  login: TerminalLogin,
): ToolItem {
  const { command, name } = FORGE_CLIS[cli.forge]
  const item: ToolItem = {
    ...baseItem(cli),
    key: cli.forge,
    avatar: command.slice(0, 2),
    name,
    details: versionText(cli, command),
  }
  if (cli.status !== 'ready') return item
  const connected = token?.cli === 'connected'
  const host = token?.cliHost
  const state = connected ? t('forgeClis.connectedState') : t('forgeClis.disconnectedState')
  return {
    ...item,
    details: `${item.details}${host ? ` · ${host}` : ''} · ${state}`,
    chip: connected
      ? { label: t('login.connected'), class: 'chip-ok' }
      : { label: t('login.notConnected'), class: 'chip-warn' },
    login: {
      label: connected ? t('forgeClis.reconnect') : t('forgeClis.connect'),
      primary: !connected,
      dialog: login,
    },
  }
}

/** A harness, with its login to the model provider once installed. */
export function harnessItem(
  harness: Harness,
  check: HarnessCheck | undefined,
  login: TerminalLogin,
): ToolItem {
  const { avatar, name } = HARNESSES[harness.id]
  const item: ToolItem = {
    ...baseItem(harness),
    key: harness.id,
    avatar,
    name,
    details: versionText(harness),
    confirmUninstall: {
      title: t('settings.uninstallTitle', { name }),
      body: t('settings.uninstallBody'),
    },
  }
  if (harness.status !== 'ready') return item
  const connection = check?.authenticated
    ? t('login.connected')
    : check && (check.error ?? t('login.notConnected'))
  return {
    ...item,
    details: connection ? `${item.details} · ${connection.toLowerCase()}` : item.details,
    login: { label: t('forgeClis.connect'), primary: false, dialog: login },
  }
}
