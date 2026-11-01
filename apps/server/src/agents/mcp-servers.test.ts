import { emptyMcpServer, type McpServerConfig } from '@kanbrigade/shared'
import { describe, expect, it } from 'vitest'
import { isAllowed } from './acp-runner.js'
import { acpSupports, toolServer } from './mcp-servers.js'

const server = (name: string): McpServerConfig => ({ ...emptyMcpServer(), name })
const servers = [server('jira'), server('my_docs'), server('my'), server('sentry-io')]

describe('toolServer', () => {
  it.each([
    ['mcp__jira__create_issue', 'jira'],
    ['jira_create_issue', 'jira'],
    ['jira-create_issue', 'jira'],
    ['jira.create_issue', 'jira'],
    ['my_docs_search', 'my_docs'],
    ['mcp__my__search', 'my'],
    ['sentry-io-list_issues', 'sentry-io'],
  ])('finds the server of %s', (name, expected) => {
    expect(toolServer({ title: name }, servers)?.name).toBe(expected)
  })

  it.each(['Read', 'mcp__kanbrigade__update_ticket', 'jirafe', 'Write hello.txt'])(
    'finds no external server for %s',
    (name) => {
      expect(toolServer({ title: name }, servers)).toBeUndefined()
    },
  )

  it('reads the server Claude declares in _meta', () => {
    const call = {
      title: 'Create an issue',
      _meta: { claudeCode: { mcpServer: { name: 'jira' } } },
    }
    expect(toolServer(call, servers)?.name).toBe('jira')
  })
})

describe('acpSupports', () => {
  it('always allows stdio, http and sse according to the capabilities', () => {
    expect(acpSupports({ ...server('a'), transport: 'stdio' })).toBe(true)
    expect(acpSupports({ ...server('a'), transport: 'http' }, { http: true })).toBe(true)
    expect(acpSupports({ ...server('a'), transport: 'sse' }, { http: true })).toBe(false)
  })
})

describe('isAllowed', () => {
  const untrusted = server('jira')
  const trusted = { ...untrusted, trustedReadOnly: true }
  const call = { toolCallId: 't', kind: 'read' as const }

  it('refuses an untrusted external server to the read-only roles, even for a read', () => {
    expect(isAllowed('spec', call, untrusted)).toBe(false)
    expect(isAllowed('review', call, untrusted)).toBe(false)
    expect(isAllowed('spec', call, trusted)).toBe(true)
    expect(isAllowed('dev', call, untrusted)).toBe(true)
    expect(isAllowed('spec', call)).toBe(true)
  })
})
