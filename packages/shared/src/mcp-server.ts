import { z } from 'zod'

/** Name of Kanbrigade's own MCP server, given to every agent: reserved in the catalog. */
export const PLATFORM_MCP_SERVER = 'kanbrigade'

/** How the agent reaches an external MCP server; `stdio` runs a local command. */
export const McpTransport = z.enum(['http', 'sse', 'stdio'])
export type McpTransport = z.infer<typeof McpTransport>

/** Who an external MCP server is given to: the three steps and the chat agent. */
export const McpRole = z.enum(['spec', 'dev', 'review', 'chat'])
export type McpRole = z.infer<typeof McpRole>

/** HTTP header or environment variable; its value is a secret. */
export const McpKeyValue = z.object({
  name: z.string().trim().min(1),
  value: z.string(),
})
export type McpKeyValue = z.infer<typeof McpKeyValue>

/**
 * Also the prefix of its tools (`mcp__<name>__<tool>`): letters, digits, `-` and `_`. Names
 * starting with `kanbrigade` are reserved: their tools would pass for the platform's.
 */
export const McpServerName = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, 'Nom de serveur MCP invalide (lettres, chiffres, - _)')
  .refine((name) => !name.toLowerCase().startsWith(PLATFORM_MCP_SERVER), 'Nom réservé à Kanbrigade')

/** External MCP server of the catalog (application settings). */
export const McpServerConfig = z
  .object({
    name: McpServerName,
    description: z.string(),
    transport: McpTransport,
    /** http and sse. */
    url: z.string().trim(),
    headers: z.array(McpKeyValue),
    /** stdio. */
    command: z.string().trim(),
    args: z.array(z.string()),
    env: z.array(McpKeyValue),
    /** Its tools are allowed to the read-only roles (spec, review, chat). */
    trustedReadOnly: z.boolean(),
  })
  .superRefine((server, ctx) => {
    if (server.transport === 'stdio' && !server.command) {
      ctx.addIssue({ code: 'custom', path: ['command'], message: 'Commande requise' })
    }
    if (server.transport !== 'stdio' && !/^https?:\/\/\S+$/.test(server.url)) {
      ctx.addIssue({ code: 'custom', path: ['url'], message: 'URL invalide' })
    }
  })
export type McpServerConfig = z.infer<typeof McpServerConfig>

export const McpServerCatalog = z.array(McpServerConfig).superRefine((servers, ctx) => {
  const seen = new Set<string>()
  servers.forEach((server, index) => {
    if (seen.has(server.name)) {
      ctx.addIssue({
        code: 'custom',
        path: [index, 'name'],
        message: `Serveur MCP « ${server.name} » en double`,
      })
    }
    seen.add(server.name)
  })
})

/** Roles of a project that get each catalog server, by server name. Absent: none. */
export const McpActivations = z.record(z.string(), z.array(McpRole))
export type McpActivations = z.infer<typeof McpActivations>

/** Catalog servers a project enables for a role. */
export function enabledMcpServers(
  catalog: McpServerConfig[],
  activations: McpActivations,
  role: McpRole,
): McpServerConfig[] {
  return catalog.filter((server) => activations[server.name]?.includes(role))
}

export function emptyMcpServer(): McpServerConfig {
  return {
    name: '',
    description: '',
    transport: 'http',
    url: '',
    headers: [],
    command: '',
    args: [],
    env: [],
    trustedReadOnly: false,
  }
}
