import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
  dir: '/tmp/session',
}

/** No secret on the command line: `ps` shows it to every process. */
const expectNoSecret = (args: string[]) =>
  expect(args.join(' ')).not.toMatch(/Bearer secret|"DEBUG" = "1"|DEBUG=1/)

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
  it('Claude: --mcp-config, a file of the session', () => {
    const { args, files } = HARNESS_DEFINITIONS.claude.sync('claude', ctx)
    expect(args[args.indexOf('--mcp-config') + 1]).toBe('/tmp/session/mcp.json')
    expectNoSecret(args)
    expect(JSON.parse(files!['/tmp/session/mcp.json']!)).toEqual({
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

  it('Codex: -c mcp_servers.<name>.*, the secrets through variables', () => {
    const { args, env } = HARNESS_DEFINITIONS.codex.sync('codex', ctx)
    const overrides = args.filter((_, i) => args[i - 1] === '-c')
    expect(overrides).toEqual([
      'mcp_servers.kanbrigade.url="http://127.0.0.1:3000/mcp/t"',
      'mcp_servers.jira.url="https://jira.example/mcp"',
      'mcp_servers.jira.env_http_headers={"Authorization" = "KANBRIGADE_MCP_TOKEN_1"}',
      'mcp_servers.playwright.command="npx"',
      'mcp_servers.playwright.args=["@playwright/mcp","--headless"]',
      'mcp_servers.playwright.env_vars=["DEBUG"]',
    ])
    expectNoSecret(args)
    expect(env).toEqual({ KANBRIGADE_MCP_TOKEN_1: 'Bearer secret', DEBUG: '1' })
  })

  it('Codex: a variable two stdio servers set differently stays inline for the second', () => {
    const other = { ...playwright, name: 'other', env: [{ name: 'DEBUG', value: '2' }] }
    const { args, env } = HARNESS_DEFINITIONS.codex.sync('codex', {
      ...ctx,
      mcpServers: [playwright, other],
    })
    expect(env).toEqual({ DEBUG: '1' })
    expect(args).toContain('mcp_servers.other.env={"DEBUG" = "2"}')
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

  it('Copilot: --additional-mcp-config, a file of the session', () => {
    const { args, files } = HARNESS_DEFINITIONS.copilot.sync('copilot', ctx)
    expect(args[args.indexOf('--additional-mcp-config') + 1]).toBe('@/tmp/session/mcp.json')
    expectNoSecret(args)
    expect(JSON.parse(files!['/tmp/session/mcp.json']!)).toEqual({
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

describe('reasoning effort', () => {
  const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1]

  it('goes on the command line of the CLIs that take one', () => {
    const effort = { ...ctx, effort: 'high' as const }
    expect(after(HARNESS_DEFINITIONS.claude.sync('claude', effort).args, '--effort')).toBe('high')
    expect(HARNESS_DEFINITIONS.codex.sync('codex', effort).args).toContain(
      'model_reasoning_effort="high"',
    )
    const copilot = HARNESS_DEFINITIONS.copilot.sync('copilot', effort).args
    expect(after(copilot, '--reasoning-effort')).toBe('high')
  })

  it('is left out without one', () => {
    for (const definition of Object.values(HARNESS_DEFINITIONS)) {
      expect(definition.sync('cli', ctx).args.join(' ')).not.toMatch(/effort/)
    }
  })

  it('is picked at launch by Copilot, over ACP by the others', () => {
    const { args } = HARNESS_DEFINITIONS.copilot.acp('dir', { effort: 'max' })
    expect(after(args, '--reasoning-effort')).toBe('max')
    expect(HARNESS_DEFINITIONS.copilot.launchEffort).toBe(true)
    for (const id of ['claude', 'codex', 'opencode'] as const) {
      expect(HARNESS_DEFINITIONS[id].launchEffort, id).toBeUndefined()
      expect(HARNESS_DEFINITIONS[id].acp('dir', { effort: 'max' }).args, id).not.toContain('max')
    }
  })
})

describe('login', () => {
  /** A CLI that answers `auth status` so. */
  function cli(output: string, code: number): string {
    const path = join(mkdtempSync(join(tmpdir(), 'kanbrigade-cli-')), 'claude')
    writeFileSync(
      path,
      `#!/bin/sh\n[ "$1 $2" = "auth status" ] || exit 2\necho '${output}'\nexit ${code}\n`,
    )
    chmodSync(path, 0o755)
    return path
  }
  const loggedIn = (path: string) => HARNESS_DEFINITIONS.claude.loggedIn!(path, process.env)

  it('is asked to Claude, whose ACP server opens a session without one', async () => {
    expect(await loggedIn(cli('{"loggedIn":true}', 0))).toBe(true)
    expect(await loggedIn(cli('{"loggedIn":false}', 1))).toBe(false)
    // A CLI that does not say: the session decides, as before.
    expect(await loggedIn(cli('unknown command', 1))).toBeUndefined()
    expect(await loggedIn('/nonexistent/claude')).toBeUndefined()
  })
})
