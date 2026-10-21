import { basename } from 'node:path'

export const MCP_SERVER_NAME = 'kanbrigade'

/**
 * Outil de la plateforme, quel que soit le nommage du harnais : `mcp__kanbrigade__update_ticket`
 * (Claude), `kanbrigade_update_ticket` (OpenCode), `kanbrigade-update_ticket` (Copilot)…
 */
export function platformToolName(name: string): string | undefined {
  const match = new RegExp(`^(?:mcp__)?${MCP_SERVER_NAME}(?:__|[_./:-])(\\w+)$`).exec(name)
  return match?.[1]
}

/** Résumé d'un appel d'outil pour le fil d'une exécution. */
export function summarizeToolInput(tool: string, input: unknown): string {
  const args = (input ?? {}) as Record<string, unknown>
  const str = (key: string) => (typeof args[key] === 'string' ? (args[key] as string) : undefined)
  const path = str('file_path') ?? str('path') ?? str('notebook_path')
  switch (tool) {
    case 'Bash':
      return truncate(str('command') ?? '')
    case 'Read':
    case 'Edit':
    case 'Write':
    case 'NotebookEdit':
      return path ? basename(path) : ''
    case 'Grep':
    case 'Glob':
      return `« ${str('pattern') ?? ''} »`
    case 'WebFetch':
      return str('url') ?? ''
    case 'WebSearch':
      return str('query') ?? ''
    default:
      return truncate(JSON.stringify(args))
  }
}

function truncate(text: string, max = 200): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine
}
