import {
  DEV_TOOLS,
  FORGE_CLIS,
  type DevTool,
  type ForgeCli,
  type ForgeTokenStatus,
  type HarnessStatus,
} from '@kanbrigade/shared'
import { t } from '@/i18n'
import { devToolDescription, devToolName, HARNESS_STATUS_CHIPS, harnessStatusLabel } from './labels'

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
  targetVersion: string
  /** Installed by Kanbrigade, older than the version it now installs. */
  updatable: boolean
  /** Installed by Kanbrigade, which can remove it. */
  removable: boolean
  chip: { label: string; class: string }
  /** Login button, once installed. */
  login?: { label: string; primary: boolean; dialog: TerminalLogin }
}

type InstallState = Pick<DevTool, 'status' | 'version' | 'targetVersion' | 'system' | 'error'>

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
    chip: { label: harnessStatusLabel(tool.status), class: HARNESS_STATUS_CHIPS[tool.status] },
  }
}

/** `gh v2.1.0 (already on the server)`, or the version to install. */
function versionText(command: string, tool: InstallState): string {
  if (tool.status !== 'ready') return `${command} v${tool.targetVersion}`
  const origin = tool.system ? ` (${t('devTools.system')})` : ''
  return `${command} v${tool.version ?? '?'}${origin}`
}

export function devToolItem(tool: DevTool): ToolItem {
  const { command } = DEV_TOOLS[tool.id]
  return {
    ...baseItem(tool),
    key: tool.id,
    avatar: command.slice(0, 2),
    name: devToolName(tool.id),
    details: `${versionText(command, tool)} · ${devToolDescription(tool.id)}`,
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
    details: versionText(command, cli),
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
