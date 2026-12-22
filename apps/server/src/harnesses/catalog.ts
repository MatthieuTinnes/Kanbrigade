import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type {
  AgentModel,
  EffortLevel,
  HarnessId,
  McpServerConfig,
  McpTransport,
  RepoAccess,
} from '@kanbrigade/shared'
import { keyValues } from '../agents/mcp-servers.js'
import { firstMessage } from '../agents/prompts.js'
import { tryExec } from '../lib/exec.js'
import VERSIONS from './versions.json' with { type: 'json' }

/** What it takes to open the interactive CLI of a sync run. */
export interface SyncContext {
  /** A read-only profile opens the CLI in its plan or read-only mode. */
  access: RepoAccess
  /** The platform MCP server first, then the external ones the project enables for the role. */
  mcpServers: McpServerConfig[]
  systemPrompt: string
  prompt: string
  model?: string
  /** Reasoning effort; absent: the model's default. */
  effort?: EffortLevel
  /**
   * Private folder of the session (`TmuxSessions.privateDir`): the MCP servers' headers and
   * variables are secrets, written to a file there rather than on the command line.
   */
  dir: string
}

export interface Launch {
  command: string
  args: string[]
  env?: Record<string, string>
  /** Files to write (0600) before starting, by absolute path in the session's folder. */
  files?: Record<string, string>
}

/**
 * What Kanbrigade knows about a harness: its npm packages (pinned versions, the ones
 * this version knows how to drive: `versions.json`, `pnpm tools:bump`) and how to start its ACP
 * server and its CLI. `dir` is the harness's install folder.
 */
export interface HarnessDefinition {
  id: HarnessId
  packages: string[]
  /** Version of the harness itself, shown in the settings. */
  version: string
  /**
   * ACP server of the async mode. The model and the effort only appear there if they do not go
   * through ACP.
   */
  acp(dir: string, options: { model?: string; effort?: EffortLevel; mcpServers?: string[] }): Launch
  /** Interactive CLI: sync mode and login. */
  cli(dir: string): string
  /** CLI arguments to log in to the provider. */
  login: string[]
  /**
   * Whether the CLI says it is logged in, for a harness whose ACP server opens a session without
   * a login; undefined when it does not say.
   */
  loggedIn?(cli: string, env: NodeJS.ProcessEnv): Promise<boolean | undefined>
  sync(cli: string, ctx: SyncContext): Launch
  /**
   * Project-level skill folders the harness discovers, relative to its working folder. The
   * library skills get installed in the first one; a skill of the same name in any of them comes
   * from the repository and wins.
   */
  skillDirs: string[]
  /** MCP transports the CLI can be given; the others are skipped. */
  syncTransports: McpTransport[]
  /** The model is picked at launch: the list comes from the CLI, not from ACP. */
  cliModels?(cli: string): Promise<AgentModel[]>
  /** The reasoning effort is picked at launch (`acp()` takes it), not through ACP. */
  launchEffort?: boolean
}

const bin = (dir: string, name: string) => join(dir, 'node_modules', '.bin', name)

/** The Claude SDK ships the native CLI in a platform-specific package. */
function claudeCli(dir: string): string {
  const scope = join(dir, 'node_modules', '@anthropic-ai')
  const pkg = existsSync(scope)
    ? readdirSync(scope).find(
        (name) => name.startsWith('claude-agent-sdk-') && existsSync(join(scope, name, 'claude')),
      )
    : undefined
  return pkg ? join(scope, pkg, 'claude') : 'claude'
}

const claude: HarnessDefinition = {
  id: 'claude',
  ...VERSIONS.claude,
  acp: (dir) => ({
    command: bin(dir, 'claude-agent-acp'),
    args: [],
    // Questions go through `elicitation/create`, but `ask_user` can wait too.
    env: { MCP_TOOL_TIMEOUT: String(24 * 3600_000) },
  }),
  cli: claudeCli,
  login: ['auth', 'login'],
  loggedIn: claudeLoggedIn,
  sync: (cli, ctx) => ({
    command: cli,
    args: [
      '--mcp-config',
      join(ctx.dir, 'mcp.json'),
      '--append-system-prompt',
      ctx.systemPrompt,
      ...(ctx.access === 'read' ? ['--permission-mode', 'plan'] : []),
      ...(ctx.model ? ['--model', ctx.model] : []),
      ...(ctx.effort ? ['--effort', ctx.effort] : []),
      ctx.prompt,
    ],
    files: {
      [join(ctx.dir, 'mcp.json')]: JSON.stringify({ mcpServers: servers(ctx, claudeServer) }),
    },
  }),
  skillDirs: ['.claude/skills'],
  syncTransports: ['http', 'sse', 'stdio'],
}

const codex: HarnessDefinition = {
  id: 'codex',
  // With the Codex CLI pinned too: the adapter only gives it a range.
  ...VERSIONS.codex,
  acp: (dir) => ({ command: bin(dir, 'codex-acp'), args: [] }),
  cli: (dir) => bin(dir, 'codex'),
  login: ['login', '--device-auth'],
  sync: (cli, ctx) => {
    const { args, env } = codexServers(ctx.mcpServers)
    return {
      command: cli,
      args: [
        ...args,
        ...(ctx.access === 'read' ? ['--sandbox', 'read-only'] : []),
        ...(ctx.model ? ['--model', ctx.model] : []),
        ...(ctx.effort ? ['-c', `model_reasoning_effort=${JSON.stringify(ctx.effort)}`] : []),
        firstMessage(ctx.systemPrompt, ctx.prompt),
      ],
      env,
    }
  },
  skillDirs: ['.agents/skills'],
  // Codex only speaks streamable HTTP and stdio.
  syncTransports: ['http', 'stdio'],
}

const opencode: HarnessDefinition = {
  id: 'opencode',
  ...VERSIONS.opencode,
  acp: (dir, { mcpServers = [] }) => ({
    command: bin(dir, 'opencode'),
    args: ['acp'],
    // OpenCode allows everything by default: it asks, and Kanbrigade decides according to the
    // role. The tools of the external MCP servers too.
    env: {
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        permission: {
          edit: 'ask',
          bash: 'ask',
          webfetch: 'ask',
          ...Object.fromEntries(mcpServers.map((name) => [`${name}_*`, 'ask'])),
        },
      }),
    },
  }),
  cli: (dir) => bin(dir, 'opencode'),
  login: ['auth', 'login'],
  sync: (cli, ctx) => ({
    command: cli,
    args: [
      '--prompt',
      firstMessage(ctx.systemPrompt, ctx.prompt),
      ...(ctx.access === 'read' ? ['--agent', 'plan'] : []),
      ...(ctx.model ? ['--model', ctx.model] : []),
      // The TUI takes no effort (variant): only the async mode sets it, over ACP.
    ],
    env: {
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        mcp: servers(ctx, opencodeServer),
      }),
    },
  }),
  // Also reads the folders of Claude Code and Codex.
  skillDirs: ['.opencode/skills', '.opencode/skill', '.claude/skills', '.agents/skills'],
  syncTransports: ['http', 'sse', 'stdio'],
}

const copilot: HarnessDefinition = {
  id: 'copilot',
  ...VERSIONS.copilot,
  // Copilot does not expose its models nor its efforts over ACP: they are picked at launch.
  acp: (dir, { model, effort }) => ({
    command: bin(dir, 'copilot'),
    args: [
      '--acp',
      '--stdio',
      ...(model ? ['--model', model] : []),
      ...(effort ? ['--reasoning-effort', effort] : []),
    ],
  }),
  cli: (dir) => bin(dir, 'copilot'),
  login: ['login'],
  sync: (cli, ctx) => ({
    command: cli,
    args: [
      '--additional-mcp-config',
      `@${join(ctx.dir, 'mcp.json')}`,
      ...(ctx.access === 'read' ? ['--deny-tool', 'write'] : []),
      ...(ctx.model ? ['--model', ctx.model] : []),
      ...(ctx.effort ? ['--reasoning-effort', ctx.effort] : []),
      '--interactive',
      firstMessage(ctx.systemPrompt, ctx.prompt),
    ],
    files: {
      [join(ctx.dir, 'mcp.json')]: JSON.stringify({ mcpServers: servers(ctx, copilotServer) }),
    },
  }),
  skillDirs: ['.github/skills', '.claude/skills', '.agents/skills'],
  syncTransports: ['http', 'sse', 'stdio'],
  cliModels: copilotModels,
  launchEffort: true,
}

/** MCP servers of a CLI's config file, by name. */
function servers(ctx: SyncContext, shape: (server: McpServerConfig) => object) {
  return Object.fromEntries(ctx.mcpServers.map((server) => [server.name, shape(server)]))
}

function claudeServer(server: McpServerConfig): object {
  return server.transport === 'stdio'
    ? { type: 'stdio', command: server.command, args: server.args, env: keyValues(server.env) }
    : { type: server.transport, url: server.url, headers: keyValues(server.headers) }
}

/**
 * `-c` overrides of Codex: TOML values, of which JSON strings and arrays are valid. Codex only
 * takes its MCP servers from its configuration or the command line: the secrets reach it as
 * variables instead, which it reads by name (`env_http_headers` for the headers, `env_vars` for
 * the variables it passes on to a stdio server). Only the URLs stay on the command line (the
 * platform's per-run token, revoked when the run ends).
 */
function codexServers(mcpServers: McpServerConfig[]): {
  args: string[]
  env: Record<string, string>
} {
  const env: Record<string, string> = {}
  const table = (entries: Record<string, string>) =>
    `{${Object.entries(entries)
      .map(([k, v]) => `${JSON.stringify(k)} = ${JSON.stringify(v)}`)
      .join(', ')}}`
  const values = mcpServers.flatMap((server) => {
    const key = `mcp_servers.${server.name}`
    if (server.transport !== 'stdio') {
      // Named so that Codex keeps them out of its shell commands (`*TOKEN*`).
      const headers = Object.entries(keyValues(server.headers)).map(([header, value]) => {
        const name = `KANBRIGADE_MCP_TOKEN_${Object.keys(env).length + 1}`
        env[name] = value
        return [header, name] as const
      })
      return [
        `${key}.url=${JSON.stringify(server.url)}`,
        ...(headers.length
          ? [`${key}.env_http_headers=${table(Object.fromEntries(headers))}`]
          : []),
      ]
    }
    // Under their own names: two servers giving one variable different values keep the second's
    // on the command line.
    const own: Record<string, string> = {}
    const passed: string[] = []
    for (const [name, value] of Object.entries(keyValues(server.env))) {
      if (name in env && env[name] !== value) {
        own[name] = value
      } else {
        env[name] = value
        passed.push(name)
      }
    }
    return [
      `${key}.command=${JSON.stringify(server.command)}`,
      `${key}.args=${JSON.stringify(server.args)}`,
      ...(passed.length ? [`${key}.env_vars=${JSON.stringify(passed)}`] : []),
      ...(Object.keys(own).length ? [`${key}.env=${table(own)}`] : []),
    ]
  })
  return { args: values.flatMap((value) => ['-c', value]), env }
}

function opencodeServer(server: McpServerConfig): object {
  return server.transport === 'stdio'
    ? {
        type: 'local',
        command: [server.command, ...server.args],
        environment: keyValues(server.env),
        enabled: true,
      }
    : { type: 'remote', url: server.url, headers: keyValues(server.headers), enabled: true }
}

function copilotServer(server: McpServerConfig): object {
  return server.transport === 'stdio'
    ? {
        type: 'local',
        command: server.command,
        args: server.args,
        env: keyValues(server.env),
        tools: ['*'],
      }
    : { type: server.transport, url: server.url, headers: keyValues(server.headers), tools: ['*'] }
}

/** `claude auth status`: exits with 1 when nobody is logged in. */
async function claudeLoggedIn(cli: string, env: NodeJS.ProcessEnv): Promise<boolean | undefined> {
  const out = await tryExec(cli, ['auth', 'status'], { env, timeoutMs: 30_000, okCodes: [1] })
  try {
    const { loggedIn } = JSON.parse(out ?? '') as { loggedIn?: unknown }
    return typeof loggedIn === 'boolean' ? loggedIn : undefined
  } catch {
    return undefined
  }
}

/** Models listed by `copilot help config`, under the `model` key. */
async function copilotModels(cli: string): Promise<AgentModel[]> {
  const out = await tryExec(cli, ['help', 'config'], { timeoutMs: 30_000 })
  if (!out) return []
  const lines = out.split('\n')
  const start = lines.findIndex((l) => /^\s*`model`:/.test(l))
  if (start < 0) return []
  const models: AgentModel[] = []
  for (const line of lines.slice(start + 1)) {
    const match = /^\s+- "([^"]+)"/.exec(line)
    if (!match) break
    models.push({ value: match[1]!, label: match[1]! })
  }
  return models
}

export const HARNESS_DEFINITIONS: Record<HarnessId, HarnessDefinition> = {
  claude,
  codex,
  opencode,
  copilot,
}
