import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import type { HarnessId } from '@kanbrigade/shared'

/*
 * Latest upstream releases of the tools Kanbrigade installs on demand, with their checksums:
 * the sources of `pnpm tools:bump` (`bump-tools.ts`).
 */

/** `src/dev-tools/versions.json`. */
export interface ToolVersions {
  mise: { version: string; sha256: { x64: string; arm64: string } }
  gh: { version: string; sha256: { amd64: string; arm64: string } }
  glab: { version: string; sha256: { amd64: string; arm64: string } }
  chromium: { version: string; url: string; sha256: string }
  jdk: { release: string; url: string; sha256: string }
}

export interface HarnessVersion {
  /** npm packages, at exact versions. */
  packages: string[]
  /** Version of the harness itself, shown in the settings. */
  version: string
}

/** `src/harnesses/versions.json`. */
export type HarnessVersions = Record<HarnessId, HarnessVersion>

const TIMEOUT_MS = 60_000
const DOWNLOAD_TIMEOUT_MS = 15 * 60_000

async function fetchOk(url: string, headers: Record<string, string> = {}, timeoutMs = TIMEOUT_MS) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) })
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  return response
}

const fetchText = async (url: string, headers?: Record<string, string>) =>
  (await fetchOk(url, headers)).text()

const fetchJson = async <T>(url: string, headers?: Record<string, string>) =>
  (await (await fetchOk(url, headers)).json()) as T

/** The workflow's token lifts the API's rate limit of 60 requests an hour. */
function githubHeaders(): Record<string, string> {
  const token = process.env.GITHUB_TOKEN
  return {
    accept: 'application/vnd.github+json',
    ...(token && { authorization: `Bearer ${token}` }),
  }
}

/** Latest release of a GitHub repository, without the tag's `v`. */
async function githubLatest(repo: string): Promise<string> {
  const { tag_name } = await fetchJson<{ tag_name: string }>(
    `https://api.github.com/repos/${repo}/releases/latest`,
    githubHeaders(),
  )
  return tag_name.replace(/^v/, '')
}

/** SHA-256 of `file` in a checksum list (`<hex>  <file>`, the name maybe as `./file` or `*file`). */
export function checksumOf(list: string, file: string): string {
  for (const line of list.split('\n')) {
    const [hex, name] = line.trim().split(/\s+/)
    if (name?.replace(/^(\*|\.\/)/, '') !== file) continue
    if (hex && /^[0-9a-f]{64}$/.test(hex)) return hex
  }
  throw new Error(`No SHA-256 checksum for ${file}`)
}

/** SHA-256 of a download, streamed: for archives whose releases publish no checksum. */
async function sha256Of(url: string): Promise<string> {
  const response = await fetchOk(url, {}, DOWNLOAD_TIMEOUT_MS)
  const hash = createHash('sha256')
  for await (const chunk of response.body!) hash.update(chunk)
  return hash.digest('hex')
}

/** Latest version of each tool; the current one, as is, when it is already the latest. */
export const TOOL_SOURCES: {
  [K in keyof ToolVersions]: (current: ToolVersions[K]) => Promise<ToolVersions[K]>
} = {
  async mise(current) {
    const version = await githubLatest('jdx/mise')
    if (version === current.version) return current
    const list = await fetchText(
      `https://github.com/jdx/mise/releases/download/v${version}/SHASUMS256.txt`,
    )
    return {
      version,
      sha256: {
        x64: checksumOf(list, `mise-v${version}-linux-x64`),
        arm64: checksumOf(list, `mise-v${version}-linux-arm64`),
      },
    }
  },

  async gh(current) {
    const version = await githubLatest('cli/cli')
    if (version === current.version) return current
    const list = await fetchText(
      `https://github.com/cli/cli/releases/download/v${version}/gh_${version}_checksums.txt`,
    )
    return {
      version,
      sha256: {
        amd64: checksumOf(list, `gh_${version}_linux_amd64.tar.gz`),
        arm64: checksumOf(list, `gh_${version}_linux_arm64.tar.gz`),
      },
    }
  },

  async glab(current) {
    const { tag_name } = await fetchJson<{ tag_name: string }>(
      'https://gitlab.com/api/v4/projects/gitlab-org%2Fcli/releases/permalink/latest',
    )
    const version = tag_name.replace(/^v/, '')
    if (version === current.version) return current
    const list = await fetchText(
      `https://gitlab.com/gitlab-org/cli/-/releases/v${version}/downloads/checksums.txt`,
    )
    return {
      version,
      sha256: {
        amd64: checksumOf(list, `glab_${version}_linux_amd64.tar.gz`),
        arm64: checksumOf(list, `glab_${version}_linux_arm64.tar.gz`),
      },
    }
  },

  /** Stable channel of Chrome for Testing. Google publishes no checksum: the archive's own. */
  async chromium(current) {
    const { channels } = await fetchJson<{
      channels: {
        Stable: {
          version: string
          downloads: Record<string, { platform: string; url: string }[]>
        }
      }
    }>(
      'https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json',
    )
    const { version, downloads } = channels.Stable
    if (version === current.version) return current
    const url = downloads['chrome-headless-shell']?.find((d) => d.platform === 'linux64')?.url
    if (!url) throw new Error(`No linux64 headless shell in Chrome for Testing ${version}`)
    return { version, url, sha256: await sha256Of(url) }
  },

  /** Latest Temurin 17: the major version stays, sdkmanager and Gradle require it. */
  async jdk(current) {
    const [asset] = await fetchJson<
      { release_name: string; binary: { package: { link: string; checksum: string } } }[]
    >(
      'https://api.adoptium.net/v3/assets/latest/17/hotspot?architecture=x64&image_type=jdk&os=linux&vendor=eclipse',
    )
    if (!asset) throw new Error('No Temurin 17 release for Linux x64')
    const release = asset.release_name.replace(/^jdk-/, '')
    if (release === current.release) return current
    return { release, url: asset.binary.package.link, sha256: asset.binary.package.checksum }
  },
}

interface Manifest {
  version: string
  dependencies?: Record<string, string>
  /** Claude Code version the Claude Agent SDK ships. */
  claudeCodeVersion?: string
}

/** Manifest of an npm package, at a version or a dist-tag. */
function manifest(pkg: string, version = 'latest'): Promise<Manifest> {
  return fetchJson<Manifest>(`https://registry.npmjs.org/${pkg}/${version}`)
}

/** Exact version of a dependency: the latest matching its range when it is not exact. */
async function dependencyVersion(of: Manifest, dependency: string): Promise<string> {
  const range = of.dependencies?.[dependency]
  if (!range) throw new Error(`No ${dependency} in the dependencies`)
  if (/^\d+\.\d+\.\d+$/.test(range)) return range
  const { stdout } = await promisify(execFile)(
    'npm',
    ['view', `${dependency}@${range}`, 'version', '--json'],
    { timeout: TIMEOUT_MS },
  )
  const versions = JSON.parse(stdout) as string | string[]
  const latest = Array.isArray(versions) ? versions.at(-1) : versions
  if (!latest) throw new Error(`No ${dependency} version matches ${range}`)
  return latest
}

/** Package pinned alone: the harness's version is its own. */
async function single(pkg: string): Promise<HarnessVersion> {
  const { version } = await manifest(pkg)
  return { packages: [`${pkg}@${version}`], version }
}

/** Latest version of each harness, with the version shown in the settings. */
export const HARNESS_SOURCES: Record<HarnessId, () => Promise<HarnessVersion>> = {
  /** The ACP adapter pins the Claude Agent SDK, which ships the Claude Code CLI. */
  async claude() {
    const acp = await manifest('@agentclientprotocol/claude-agent-acp')
    const sdkVersion = await dependencyVersion(acp, '@anthropic-ai/claude-agent-sdk')
    const sdk = await manifest('@anthropic-ai/claude-agent-sdk', sdkVersion)
    if (!sdk.claudeCodeVersion) throw new Error(`No claudeCodeVersion in the SDK ${sdkVersion}`)
    return {
      packages: [`@agentclientprotocol/claude-agent-acp@${acp.version}`],
      version: sdk.claudeCodeVersion,
    }
  },

  /** The ACP adapter only gives the Codex CLI a range: pinned too, at its latest match. */
  async codex() {
    const acp = await manifest('@agentclientprotocol/codex-acp')
    const codex = await dependencyVersion(acp, '@openai/codex')
    return {
      packages: [`@agentclientprotocol/codex-acp@${acp.version}`, `@openai/codex@${codex}`],
      version: codex,
    }
  },

  opencode: () => single('opencode-ai'),
  copilot: () => single('@github/copilot'),
}
