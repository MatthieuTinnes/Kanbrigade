import { emptyMcpServer, type McpServerConfig } from '@kanbrigade/shared'
import { describe, expect, it } from 'vitest'
import { platformMcpServer } from '../agents/mcp-servers.js'
import { HARNESS_DEFINITIONS, type SyncContext } from './catalog.js'
import { HARNESS_LOCKFILES } from './lockfiles.js'
import { harnessManifest } from './manifest.js'

const jira: McpServerConfig = {
  ...emptyMcpServer(),
  name: 'jira',
  url: 'https://jira.example/mcp',
  headers: [{ name: 'Authorization', value: 'Bearer secret' }],
}
const playwright: McpServerConfig = {
  ...emptyMcpServer(),
  name: 'playwright',
  transport: 'stdio',
  command: 'npx',
  args: ['@playwright/mcp', '--headless'],
  env: [{ name: 'DEBUG', value: '1' }],
}

const ctx: SyncContext = {
  access: 'write',
  mcpServers: [platformMcpServer('http://127.0.0.1:3000/mcp/t'), jira, playwright],
  systemPrompt: 'System',
  prompt: 'Go',
}

const after = (args: string[], flag: string) => JSON.parse(args[args.indexOf(flag) + 1]!)

describe('lockfiles', () => {
  it('lock the pinned packages of every harness', () => {
    // `npm ci` refuses a lockfile out of sync with package.json: regenerate it with
    // `pnpm tools:bump --relock` after editing versions.json by hand.
    for (const [id, definition] of Object.entries(HARNESS_DEFINITIONS)) {
      const { dependencies } = harnessManifest(definition.packages)
      expect(
        HARNESS_LOCKFILES[id as keyof typeof HARNESS_DEFINITIONS].packages[''].dependencies,
        id,
      ).toEqual(dependencies)
    }
  })

  it('splits scoped package specs', () => {
    expect(harnessManifest(['@openai/codex@0.160.1', 'opencode-ai@1.19.3']).dependencies).toEqual({
      '@openai/codex': '0.160.1',
      'opencode-ai': '1.19.3',
    })
    expect(() => harnessManifest(['@openai/codex'])).toThrow()
  })
})

describe('sync() MCP servers', () => {
  it('Claude: --mcp-config', () => {
    const { args } = HARNESS_DEFINITIONS.claude.sync('claude', ctx)
    expect(after(args, '--mcp-config')).toEqual({
      mcpServers: {
        kanbrigade: { type: 'http', url: 'http://127.0.0.1:3000/mcp/t', headers: {} },
        jira: {
          type: 'http',
          url: 'https://jira.example/mcp',
          headers: { Authorization: 'Bearer secret' },
        },
        playwright: {
          type: 'stdio',
          command: 'npx',
          args: ['@playwright/mcp', '--headless'],
          env: { DEBUG: '1' },
        },
      },
    })
  })

  it('Codex: -c mcp_servers.<name>.*', () => {
    const { args } = HARNESS_DEFINITIONS.codex.sync('codex', ctx)
    const overrides = args.filter((_, i) => args[i - 1] === '-c')
    expect(overrides).toEqual([
      'mcp_servers.kanbrigade.url="http://127.0.0.1:3000/mcp/t"',
      'mcp_servers.jira.url="https://jira.example/mcp"',
      'mcp_servers.jira.http_headers={"Authorization" = "Bearer secret"}',
      'mcp_servers.playwright.command="npx"',
      'mcp_servers.playwright.args=["@playwright/mcp","--headless"]',
      'mcp_servers.playwright.env={"DEBUG" = "1"}',
    ])
  })

  it('OpenCode: OPENCODE_CONFIG_CONTENT.mcp', () => {
    const { env } = HARNESS_DEFINITIONS.opencode.sync('opencode', ctx)
    expect(JSON.parse(env!.OPENCODE_CONFIG_CONTENT!).mcp).toEqual({
      kanbrigade: {
        type: 'remote',
        url: 'http://127.0.0.1:3000/mcp/t',
        headers: {},
        enabled: true,
      },
      jira: {
        type: 'remote',
        url: 'https://jira.example/mcp',
        headers: { Authorization: 'Bearer secret' },
        enabled: true,
      },
      playwright: {
        type: 'local',
        command: ['npx', '@playwright/mcp', '--headless'],
        environment: { DEBUG: '1' },
        enabled: true,
      },
    })
  })

  it('Copilot: --additional-mcp-config', () => {
    const { args } = HARNESS_DEFINITIONS.copilot.sync('copilot', ctx)
    expect(after(args, '--additional-mcp-config')).toEqual({
      mcpServers: {
        kanbrigade: {
          type: 'http',
          url: 'http://127.0.0.1:3000/mcp/t',
          headers: {},
          tools: ['*'],
        },
        jira: {
          type: 'http',
          url: 'https://jira.example/mcp',
          headers: { Authorization: 'Bearer secret' },
          tools: ['*'],
        },
        playwright: {
          type: 'local',
          command: 'npx',
          args: ['@playwright/mcp', '--headless'],
          env: { DEBUG: '1' },
          tools: ['*'],
        },
      },
    })
  })

  it('OpenCode asks before the tools of the external servers in async mode', () => {
    const { env } = HARNESS_DEFINITIONS.opencode.acp('dir', { mcpServers: ['jira'] })
    expect(JSON.parse(env!.OPENCODE_CONFIG_CONTENT!).permission).toMatchObject({ 'jira_*': 'ask' })
  })

  it('Codex does not take sse servers', () => {
    expect(HARNESS_DEFINITIONS.codex.syncTransports).not.toContain('sse')
  })
})
