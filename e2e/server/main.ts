/**
 * Kanbrigade server for the end-to-end tests: the real application (API, WebSocket, MCP
 * servers, Vue build) on a throwaway DATA_DIR, with scripted agents in place of the harnesses.
 * Playwright starts it (`playwright.config.ts`); `pnpm --filter @kanbrigade/e2e server` starts it
 * alone, to explore the UI with fake agents.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildApp } from '@kanbrigade/server/src/app.js'
import { config } from '@kanbrigade/server/src/config.js'
import { E2E_PORT, E2E_ROOT, fixtureRepo } from '../paths.js'
import { FakeAgentRunner, FakeChatRunner, FakeForges, type FakePull } from './fakes.js'

const serverDir = resolve(import.meta.dirname, '../../apps/server')
const webDistDir = resolve(import.meta.dirname, '../../apps/web/dist')
if (!existsSync(join(webDistDir, 'index.html'))) {
  console.error('No web build: run `pnpm --filter @kanbrigade/web build` first.')
  process.exit(1)
}

rmSync(E2E_ROOT, { recursive: true, force: true })
const dataDir = join(E2E_ROOT, 'data')
mkdirSync(dataDir, { recursive: true })

// The `default` user's processes use the server's HOME and environment: an empty HOME and no
// token, so that the tests never reach the developer's forge or provider accounts.
const home = join(E2E_ROOT, 'home')
mkdirSync(home, { recursive: true })
process.env.HOME = home
// GitHub URLs of the fake forge clone the fixture repositories.
writeFileSync(
  join(home, '.gitconfig'),
  `[url "${fixtureRepo('')}/"]\n\tinsteadOf = https://github.com/e2e/\n`,
)
for (const name of Object.keys(process.env)) {
  if (/^(XDG_|GH_|GLAB_|GITHUB_|GITLAB_|ANTHROPIC_|OPENAI_|CODEX_|CLAUDE_)/.test(name)) {
    delete process.env[name]
  }
}

/** A local git repository the tests create projects from. */
function createRepo(name: string, files: Record<string, string>) {
  const dir = fixtureRepo(name)
  execFileSync('git', ['init', '-q', '-b', 'main', dir])
  for (const [file, content] of Object.entries(files)) writeFileSync(join(dir, file), content)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir })
  git('add', '.')
  git('-c', 'user.email=e2e@example.com', '-c', 'user.name=E2E', 'commit', '-q', '-m', 'init')
  // `https://github.com/e2e/<name>.git` is rewritten to `<fixtures>/<name>.git`.
  symlinkSync(name, `${dir}.git`)
}
createRepo('demo', {
  'README.md': '# Demo\n\nRepository of the end-to-end tests.\n',
  'index.html': '<!doctype html><title>Demo</title><h1>Demo app</h1>\n',
})
createRepo('other', { 'README.md': '# Other\n' })

// A harness "installed" for the UI (the onboarding asks for one): the fake runners do the work.
const harness = join(dataDir, 'harnesses', 'claude')
mkdirSync(join(harness, 'fake'), { recursive: true })
writeFileSync(join(harness, 'fake', '.kanbrigade-installed'), 'fake\n')
symlinkSync('fake', join(harness, 'current'))

const forges = new FakeForges()
const app = await buildApp(
  {
    ...config,
    port: E2E_PORT,
    host: '127.0.0.1',
    // JSON logs: the warnings and errors of the server show in the Playwright output.
    isProduction: true,
    logLevel: process.env.E2E_LOG_LEVEL ?? 'warn',
    dataDir,
    dbFile: join(dataDir, 'kanbrigade.db'),
    projectsDir: join(dataDir, 'projects'),
    reposDir: join(dataDir, 'repos'),
    worktreesDir: join(dataDir, 'worktrees'),
    apksDir: join(dataDir, 'apks'),
    previewsDir: join(dataDir, 'previews'),
    harnessesDir: join(dataDir, 'harnesses'),
    skillsDir: join(dataDir, 'skills'),
    toolsDir: join(dataDir, 'tools'),
    migrationsDir: join(serverDir, 'drizzle'),
    webDistDir,
    internalUrl: `http://127.0.0.1:${E2E_PORT}`,
    allowedHosts: [],
    auth: { ...config.auth, multiUser: false },
  },
  {
    runners: [new FakeAgentRunner()],
    chatRunner: new FakeChatRunner(),
    forgeConnector: forges.connect,
  },
)
// Test-only control of the fake forge.
app.put<{ Body: FakePull }>('/e2e/forge/pulls', async (request, reply) => {
  forges.set(request.body)
  return reply.code(204).send()
})
// Issues and pull requests of a fixture repository, for the automations; and what they did there.
app.put<{
  Params: { repo: string }
  Body: { issue?: { number: number }; pull?: { number: number } }
}>('/e2e/forge/:repo', async ({ params, body }, reply) => {
  const forge = forges.repository(`https://github.com/e2e/${params.repo}`)
  if (body.issue) forge.setIssue(body.issue)
  if (body.pull) forge.setPull(body.pull)
  return reply.code(204).send()
})
app.get<{ Params: { repo: string } }>('/e2e/forge/:repo', async ({ params }) => {
  const { reviews, merges } = forges.repository(`https://github.com/e2e/${params.repo}`)
  return { reviews, merges }
})
// Feeds the automations read: the titles of their articles, the latest first.
const feeds = new Map<string, string[]>()
app.put<{ Params: { name: string }; Body: { articles: string[] } }>(
  '/e2e/feeds/:name',
  async ({ params, body }, reply) => {
    feeds.set(params.name, body.articles)
    return reply.code(204).send()
  },
)
app.get<{ Params: { name: string } }>('/e2e/feeds/:name', async ({ params }, reply) => {
  const items = (feeds.get(params.name) ?? []).map(
    (title) => `<item><title>${title}</title><description>About ${title}</description></item>`,
  )
  return reply
    .type('application/rss+xml')
    .send(`<rss version="2.0"><channel>${items.join('')}</channel></rss>`)
})
await app.ready()
// The tests read the English UI.
await app.inject({ method: 'PATCH', url: '/api/settings', payload: { language: 'en' } })

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close().finally(() => process.exit(0)))
}
await app.listen({ port: E2E_PORT, host: '127.0.0.1' })
console.log(`E2E server ready on http://127.0.0.1:${E2E_PORT}`)
