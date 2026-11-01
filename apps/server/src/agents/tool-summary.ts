import { basename } from 'node:path'
import { PLATFORM_MCP_SERVER } from '@kanbrigade/shared'

export const MCP_SERVER_NAME = PLATFORM_MCP_SERVER

/**
 * Platform tool, whatever the harness's naming: `mcp__kanbrigade__update_ticket`
 * (Claude), `kanbrigade_update_ticket` (OpenCode), `kanbrigade-update_ticket` (Copilot)…
 */
export function platformToolName(name: string): string | undefined {
  const match = new RegExp(`^(?:mcp__)?${MCP_SERVER_NAME}(?:__|[_./:-])(\\w+)$`).exec(name)
  return match?.[1]
}

/** Summary of a tool call for the thread of a run. */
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
