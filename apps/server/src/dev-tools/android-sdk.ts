import { existsSync } from 'node:fs'
import { chmod, mkdir, readdir, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { AndroidSdk } from '../agents/agent-env.js'
import { exec } from '../lib/exec.js'
import { download } from './download.js'
import type { DevToolInstaller } from './installer.js'

/**
 * Command-line tools du dépôt de Google (`repository2-3.xml`), avec leur empreinte. Pas la 23 :
 * son sdkmanager passe la main au nouveau CLI `android`, ignore `--licenses` et n'écrit aucune
 * licence ; ce CLI télécharge 250 Mo de plus dans HOME et n'écrit que celles des paquets qu'il
 * installe. Celui de la 22, déjà déclaré obsolète, les accepte encore toutes.
 */
const CMDLINE_TOOLS = {
  version: '22.0',
  url: 'https://dl.google.com/android/repository/commandlinetools-linux-15859902_latest.zip',
  sha1: '040d3996a65543d22ec4bf73e4c37aa37a8d4af4',
}

/** JDK 17 : celui que demandent sdkmanager et les versions d'Android Gradle Plugin courantes. */
const JDK = {
  release: '17.0.20.1+1',
  url: 'https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.20.1%2B1/OpenJDK17U-jdk_x64_linux_hotspot_17.0.20.1_1.tar.gz',
  sha256: '3808d1d15e3ec6bd5b84057fb5d84c33d8a1536a258146bcea2e603fc726e08e',
}

const STEP_TIMEOUT_MS = 10 * 60_000

/** SDK (`ANDROID_HOME`) et JDK installés par Kanbrigade, dans `tools/android`. */
export function androidPaths(root: string): Required<AndroidSdk> {
  return { home: join(root, 'android', 'sdk'), javaHome: join(root, 'android', 'jdk') }
}

/** SDK déjà présent sur le serveur, désigné par `ANDROID_HOME` (ou `ANDROID_SDK_ROOT`). */
export function systemAndroidSdk(): AndroidSdk | undefined {
  const home = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
  if (!home || !existsSync(home)) return undefined
  return { home, javaHome: process.env.JAVA_HOME || undefined }
}

/**
 * Command-line tools et JDK 17. Seules les licences sont acceptées à l'installation : Gradle
 * télécharge lui-même dans le SDK les plateformes et build-tools que demande chaque projet.
 */
export function androidSdkInstaller(root: string): DevToolInstaller {
  const { home, javaHome } = androidPaths(root)
  const latest = join(home, 'cmdline-tools', 'latest')
  const license = join(home, 'licenses', 'android-sdk-license')
  return {
    name: 'android-sdk',
    // Changer l'un ou l'autre propose la mise à jour.
    version: `${CMDLINE_TOOLS.version} · JDK ${JDK.release}`,
    // Sans licences acceptées, Gradle ne télécharge rien : l'installation est à refaire.
    installedPath: license,

    async detect() {
      const sdk = systemAndroidSdk()
      if (!sdk) return undefined
      const properties = join(sdk.home, 'cmdline-tools', 'latest', 'source.properties')
      const content = await readFile(properties, 'utf8').catch(() => '')
      return /^Pkg\.Revision=(.+)$/m.exec(content)?.[1]?.trim() ?? '?'
    },

    async install(work) {
      // Gradle télécharge aapt2 depuis Maven, qui ne le publie pas pour Linux arm64.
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

      // L'image n'a pas `unzip` : le `jar` du JDK extrait l'archive, sans les droits d'exécution.
      const zip = join(work, 'cmdline-tools.zip')
      await download(CMDLINE_TOOLS.url, zip, { algorithm: 'sha1', hex: CMDLINE_TOOLS.sha1 })
      await exec(join(jdk, 'bin', 'jar'), ['xf', zip], { cwd: work, timeoutMs: STEP_TIMEOUT_MS })
      const bin = join(work, 'cmdline-tools', 'bin')
      for (const file of await readdir(bin)) await chmod(join(bin, file), 0o755)

      // Le reste du SDK (plateformes, build-tools téléchargés par Gradle) est gardé.
      await mkdir(join(home, 'cmdline-tools'), { recursive: true })
      await rm(javaHome, { recursive: true, force: true })
      await rename(jdk, javaHome)
      await rm(latest, { recursive: true, force: true })
      await rename(join(work, 'cmdline-tools'), latest)

      await acceptLicenses(join(latest, 'bin', 'sdkmanager'), home, javaHome)
    },

    async uninstall() {
      await rm(join(root, 'android'), { recursive: true, force: true })
    },
  }
}

/**
 * Accepte les licences du SDK par `yes |`, et non par une réponse écrite d'avance : une entrée
 * qui s'épuise fait refuser les licences suivantes, sans que sdkmanager échoue. Échoue si la
 * licence du SDK n'est pas écrite dans `<home>/licenses`.
 */
export async function acceptLicenses(sdkmanager: string, home: string, javaHome: string) {
  const out = await exec(
    'sh',
    // Avec sa sortie d'erreur : c'est là que sdkmanager explique pourquoi il n'a rien fait.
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
