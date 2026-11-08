import { existsSync } from 'node:fs'
import { chmod, mkdir, readdir, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { AndroidSdk } from '../agents/agent-env.js'
import { exec } from '../lib/exec.js'
import { download } from './download.js'
import type { DevToolInstaller } from './installer.js'
import VERSIONS from './versions.json' with { type: 'json' }
import { pruneVersions, switchLink, versionedDir } from './versioned-dir.js'

/**
 * Command-line tools from Google's repository (`repository2-3.xml`), with their checksum. Not 23:
 * its sdkmanager hands over to the new `android` CLI, ignores `--licenses` and writes no
 * license; that CLI downloads 250 MB more into HOME and only writes those of the packages it
 * installs. The one from 22, already deprecated, still accepts them all.
 */
const CMDLINE_TOOLS = {
  version: '22.0',
  url: 'https://dl.google.com/android/repository/commandlinetools-linux-15859902_latest.zip',
  sha1: '040d3996a65543d22ec4bf73e4c37aa37a8d4af4',
}

/**
 * JDK 17: the one sdkmanager and the current Android Gradle Plugin versions require. Its latest
 * release is pinned in `versions.json` (`pnpm tools:bump`); the command-line tools above stay
 * pinned by hand.
 */
const JDK = VERSIONS.jdk

const STEP_TIMEOUT_MS = 10 * 60_000

/**
 * SDK (`ANDROID_HOME`) and JDK installed by Kanbrigade, in `tools/android`. `jdk` and
 * `sdk/cmdline-tools/latest` link to the folders of the versions in use (see `switchLink`).
 */
export function androidPaths(root: string): Required<AndroidSdk> {
  return { home: join(root, 'android', 'sdk'), javaHome: join(root, 'android', 'jdk') }
}

/** SDK already present on the server, pointed to by `ANDROID_HOME` (or `ANDROID_SDK_ROOT`). */
export function systemAndroidSdk(): AndroidSdk | undefined {
  const home = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
  if (!home || !existsSync(home)) return undefined
  return { home, javaHome: process.env.JAVA_HOME || undefined }
}

/**
 * Command-line tools and JDK 17. Only the licenses are accepted at install time: Gradle
 * itself downloads into the SDK the platforms and build-tools each project requires.
 */
export function androidSdkInstaller(root: string): DevToolInstaller {
  const { home, javaHome } = androidPaths(root)
  const latest = join(home, 'cmdline-tools', 'latest')
  const license = join(home, 'licenses', 'android-sdk-license')
  return {
    name: 'android-sdk',
    // Changing either one offers the update.
    version: `${CMDLINE_TOOLS.version} · JDK ${JDK.release}`,
    // Without accepted licenses, Gradle downloads nothing: the install has to be redone.
    installedPath: license,

    async detect() {
      const sdk = systemAndroidSdk()
      if (!sdk) return undefined
      const properties = join(sdk.home, 'cmdline-tools', 'latest', 'source.properties')
      const content = await readFile(properties, 'utf8').catch(() => '')
      return /^Pkg\.Revision=(.+)$/m.exec(content)?.[1]?.trim() ?? '?'
    },

    async install(work) {
      // Gradle downloads aapt2 from Maven, which does not publish it for Linux arm64.
      if (process.platform !== 'linux' || process.arch !== 'x64') {
        throw new Error('SDK Android prévu pour Linux x64 seulement (pas d’aapt2 pour arm64)')
      }
      const jdkArchive = join(work, 'jdk.tar.gz')
      await download(JDK.url, jdkArchive, { algorithm: 'sha256', hex: JDK.sha256 })
      const jdk = join(work, 'jdk')
      await mkdir(jdk)
      await exec('tar', ['-xzf', jdkArchive, '-C', jdk, '--strip-components=1'], {
        timeoutMs: STEP_TIMEOUT_MS,
      })

      // The image has no `unzip`: the JDK's `jar` extracts it, without execute permissions.
      const zip = join(work, 'cmdline-tools.zip')
      await download(CMDLINE_TOOLS.url, zip, { algorithm: 'sha1', hex: CMDLINE_TOOLS.sha1 })
      await exec(join(jdk, 'bin', 'jar'), ['xf', zip], { cwd: work, timeoutMs: STEP_TIMEOUT_MS })
      const bin = join(work, 'cmdline-tools', 'bin')
      for (const file of await readdir(bin)) await chmod(join(bin, file), 0o755)

      // Next to the versions in use, which a running Gradle keeps; the rest of the SDK
      // (platforms, build-tools downloaded by Gradle) is shared by every version.
      await mkdir(join(home, 'cmdline-tools'), { recursive: true })
      const jdkDir = versionedDir(javaHome)
      const toolsDir = versionedDir(latest)
      try {
        await rename(jdk, jdkDir)
        await rename(join(work, 'cmdline-tools'), toolsDir)
        await acceptLicenses(join(toolsDir, 'bin', 'sdkmanager'), home, jdkDir)
      } catch (error) {
        // Nothing switched: the version in use stays whole.
        await rm(jdkDir, { recursive: true, force: true })
        await rm(toolsDir, { recursive: true, force: true })
        throw error
      }
      await switchLink(javaHome, jdkDir)
      await switchLink(latest, toolsDir)
    },

    async uninstall() {
      await rm(join(root, 'android'), { recursive: true, force: true })
    },

    // With the platforms and build-tools Gradle downloaded.
    diskPaths: () => [join(root, 'android')],

    async prune() {
      await pruneVersions(javaHome)
      await pruneVersions(latest)
    },
  }
}

/**
 * Accepts the SDK licenses through `yes |`, not through an answer written in advance: an input
 * that runs out makes the following licenses refused, without sdkmanager failing. Fails if the
 * SDK license is not written in `<home>/licenses`.
 */
export async function acceptLicenses(sdkmanager: string, home: string, javaHome: string) {
  const out = await exec(
    'sh',
    // With its error output: that is where sdkmanager explains why it did nothing.
    ['-c', 'yes | "$0" "$@" 2>&1', sdkmanager, `--sdk_root=${home}`, '--licenses'],
    {
      env: { ...process.env, JAVA_HOME: javaHome },
      timeoutMs: STEP_TIMEOUT_MS,
    },
  )
  if (!existsSync(join(home, 'licenses', 'android-sdk-license'))) {
    const tail = out.trim().split('\n').slice(-10).join('\n')
    throw new Error(`Licences du SDK Android non acceptées par sdkmanager :\n${tail}`)
  }
}
