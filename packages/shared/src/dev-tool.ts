import { z } from 'zod'
import { HarnessStatus } from './harness.js'

/** Development tools installed on demand, so that the agents can run the projects. */
export const DevToolId = z.enum(['mise', 'android-sdk', 'chromium'])
export type DevToolId = z.infer<typeof DevToolId>

export const DEV_TOOLS: Record<DevToolId, { command: string; name: string; description: string }> =
  {
    mise: {
      command: 'mise',
      name: 'mise',
      description:
        'Installs the project’s Node, Python, Java… versions (.nvmrc, .python-version, mise.toml)',
    },
    'android-sdk': {
      command: 'sdkmanager',
      name: 'Android SDK',
      description: 'Command-line tools and JDK 17 to build Android apps with Gradle',
    },
    chromium: {
      command: 'chrome-headless-shell',
      name: 'Chromium',
      description: 'Server browser that shows the tickets’ preview in the interface',
    },
  }

/** Licenses the Android SDK install accepts on the user's behalf. */
export const ANDROID_SDK_LICENSE_URL = 'https://developer.android.com/studio/terms'

/** Development tool on the server: installed on demand, like the forge CLIs. */
export const DevTool = z.object({
  id: DevToolId,
  status: HarnessStatus,
  /** Installed version. */
  version: z.string().optional(),
  /** Version this version of Kanbrigade installs. */
  targetVersion: z.string(),
  /** Already present on the server, outside Kanbrigade: nothing to install. */
  system: z.boolean(),
  /** Failure of the last install. */
  error: z.string().optional(),
  /** What it takes on the disk, once measured (mise: with the tool versions it installed). */
  sizeBytes: z.number().optional(),
})
export type DevTool = z.infer<typeof DevTool>
