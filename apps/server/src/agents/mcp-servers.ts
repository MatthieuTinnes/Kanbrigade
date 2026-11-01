import type * as acp from '@agentclientprotocol/sdk'
import type { McpKeyValue, McpServerConfig } from '@kanbrigade/shared'
import { MCP_SERVER_NAME } from './tool-summary.js'

/** Platform MCP server of a run or a conversation, given first to every agent. */
export function platformMcpServer(url: string): McpServerConfig {
  return {
    name: MCP_SERVER_NAME,
    description: '',
    transport: 'http',
    url,
    headers: [],
    command: '',
    args: [],
    env: [],
    trustedReadOnly: true,
  }
}

export const keyValues = (entries: McpKeyValue[]): Record<string, string> =>
  Object.fromEntries(entries.map((e) => [e.name, e.value]))

/** Shape of a server in `session/new`, `session/resume` and `session/load`. */
export function toAcpMcpServer(server: McpServerConfig): acp.McpServer {
  const { name } = server
  const pairs = (entries: McpKeyValue[]) => entries.map(({ name, value }) => ({ name, value }))
  switch (server.transport) {
    case 'http':
    case 'sse':
      return { type: server.transport, name, url: server.url, headers: pairs(server.headers) }
    case 'stdio':
      return { name, command: server.command, args: server.args, env: pairs(server.env) }
  }
}

/** stdio is mandatory in ACP; http and sse are capabilities of the agent. */
export function acpSupports(server: McpServerConfig, caps?: acp.McpCapabilities): boolean {
  if (server.transport === 'stdio') return true
  return Boolean(caps?.[server.transport])
}

/** Fields of a tool call (or of a permission request) where the harness names the tool. */
export interface NamedToolCall {
  title?: string | null
  name?: string | null
  _meta?: { [key: string]: unknown } | null
}

/**
 * External server a tool comes from, whatever the harness's naming: `mcp__<server>__<tool>`
 * (Claude), `<server>_<tool>` (OpenCode), `<server>-<tool>` (Copilot), `<server>.<tool>`…
 * Claude also gives the server in `_meta.claudeCode.mcpServer`.
 */
export function toolServer(
  toolCall: NamedToolCall,
  servers: McpServerConfig[],
): McpServerConfig | undefined {
  const claude = (toolCall._meta?.claudeCode ?? {}) as {
    toolName?: unknown
    mcpServer?: { name?: unknown }
  }
  const declared = claude.mcpServer?.name
  if (typeof declared === 'string') {
    const server = servers.find((s) => s.name === declared)
    if (server) return server
  }
  const names = [claude.toolName, toolCall.name, toolCall.title].filter(
    (n): n is string => typeof n === 'string' && n.length > 0,
  )
  // Longest name first: `a_b_tool` belongs to `a_b` rather than to `a`.
  const byLength = [...servers].sort((a, b) => b.name.length - a.name.length)
  for (const name of names) {
    const server = byLength.find((s) => toolPrefix(s.name).test(name))
    if (server) return server
  }
  return undefined
}

// Server names hold no regex metacharacter (`McpServerName`).
const toolPrefix = (server: string) => new RegExp(`^(?:mcp__)?${server}(?:__|[_./:-])\\w`)
