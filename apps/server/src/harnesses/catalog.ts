import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentModel, AgentRole, HarnessId } from '@kanbrigade/shared'
import { MCP_SERVER_NAME } from '../agents/tool-summary.js'
import { tryExec } from '../lib/exec.js'

/** Ce qu'il faut pour ouvrir le CLI interactif d'une exécution synchrone. */
export interface SyncContext {
  role: AgentRole
  mcpUrl: string
  systemPrompt: string
  prompt: string
  model?: string
}

export interface Launch {
  command: string
  args: string[]
  env?: Record<string, string>
}

/**
 * Ce que Kanbrigade sait d'un harnais : ses paquets npm (versions figées, celles
 * que cette version sait piloter) et comment lancer son serveur ACP et son CLI.
 * `dir` est le dossier d'installation du harnais.
 */
export interface HarnessDefinition {
  id: HarnessId
  packages: string[]
  /** Version du harnais lui-même, affichée dans les réglages. */
  version: string
  /** Serveur ACP du mode asynchrone. Le modèle n'y figure que s'il ne passe pas par ACP. */
  acp(dir: string, options: { model?: string }): Launch
  /** CLI interactif : mode synchrone et connexion. */
  cli(dir: string): string
  /** Arguments du CLI pour se connecter au fournisseur. */
  login: string[]
  sync(cli: string, ctx: SyncContext): Launch
  /** Le modèle se choisit au lancement : la liste vient du CLI, pas d'ACP. */
  cliModels?(cli: string): Promise<AgentModel[]>
}

const bin = (dir: string, name: string) => join(dir, 'node_modules', '.bin', name)

/** Rôle et ticket d'abord, comme l'agent asynchrone qui les reçoit dans son premier message. */
const firstMessage = (ctx: SyncContext) => `${ctx.systemPrompt}\n\n---\n\n${ctx.prompt}`

/** Le SDK Claude embarque le CLI natif dans un paquet propre à la plateforme. */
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
  packages: ['@agentclientprotocol/claude-agent-acp@0.94.0'],
  version: '2.1.303',
  acp: (dir) => ({
    command: bin(dir, 'claude-agent-acp'),
    args: [],
    // Les questions passent par `elicitation/create`, mais `ask_user` peut attendre aussi.
    env: { MCP_TOOL_TIMEOUT: String(24 * 3600_000) },
  }),
  cli: claudeCli,
  login: ['auth', 'login'],
  sync: (cli, ctx) => ({
    command: cli,
    args: [
      '--mcp-config',
      JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: { type: 'http', url: ctx.mcpUrl } } }),
      '--append-system-prompt',
      ctx.systemPrompt,
      ...(ctx.role === 'spec' ? ['--permission-mode', 'plan'] : []),
      ...(ctx.model ? ['--model', ctx.model] : []),
      ctx.prompt,
    ],
  }),
}

const codex: HarnessDefinition = {
  id: 'codex',
  packages: ['@agentclientprotocol/codex-acp@2.2.2'],
  version: '0.160.1',
  acp: (dir) => ({ command: bin(dir, 'codex-acp'), args: [] }),
  cli: (dir) => bin(dir, 'codex'),
  login: ['login', '--device-auth'],
  sync: (cli, ctx) => ({
    command: cli,
    args: [
      '-c',
      `mcp_servers.${MCP_SERVER_NAME}.url="${ctx.mcpUrl}"`,
      '-c',
      `mcp_servers.${MCP_SERVER_NAME}.tool_timeout_sec=${24 * 3600}`,
      ...(ctx.role === 'spec' ? ['--sandbox', 'read-only'] : []),
      ...(ctx.model ? ['--model', ctx.model] : []),
      firstMessage(ctx),
    ],
  }),
}

const opencode: HarnessDefinition = {
  id: 'opencode',
  packages: ['opencode-ai@1.19.3'],
  version: '1.19.3',
  acp: (dir) => ({
    command: bin(dir, 'opencode'),
    args: ['acp'],
    // OpenCode accorde tout par défaut : il demande, et Kanbrigade décide selon le rôle.
    env: {
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        permission: { edit: 'ask', bash: 'ask', webfetch: 'ask' },
      }),
    },
  }),
  cli: (dir) => bin(dir, 'opencode'),
  login: ['auth', 'login'],
  sync: (cli, ctx) => ({
    command: cli,
    args: [
      '--prompt',
      firstMessage(ctx),
      ...(ctx.role === 'spec' ? ['--agent', 'plan'] : []),
      ...(ctx.model ? ['--model', ctx.model] : []),
    ],
    env: {
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        mcp: { [MCP_SERVER_NAME]: { type: 'remote', url: ctx.mcpUrl, enabled: true } },
      }),
    },
  }),
}

const copilot: HarnessDefinition = {
  id: 'copilot',
  packages: ['@github/copilot@1.0.102'],
  version: '1.0.102',
  // Copilot n'expose pas ses modèles par ACP : le modèle se choisit au lancement.
  acp: (dir, { model }) => ({
    command: bin(dir, 'copilot'),
    args: ['--acp', '--stdio', ...(model ? ['--model', model] : [])],
  }),
  cli: (dir) => bin(dir, 'copilot'),
  login: ['login'],
  sync: (cli, ctx) => ({
    command: cli,
    args: [
      '--additional-mcp-config',
      JSON.stringify({
        mcpServers: { [MCP_SERVER_NAME]: { type: 'http', url: ctx.mcpUrl, tools: ['*'] } },
      }),
      ...(ctx.role === 'spec' ? ['--deny-tool', 'write'] : []),
      ...(ctx.model ? ['--model', ctx.model] : []),
      '--interactive',
      firstMessage(ctx),
    ],
  }),
  cliModels: copilotModels,
}

/** Modèles listés par `copilot help config`, sous la clé `model`. */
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
