import { z } from 'zod'
import { HarnessStatus } from './harness.js'

/** Outils de développement installés à la demande, pour que les agents lancent les projets. */
export const DevToolId = z.enum(['mise'])
export type DevToolId = z.infer<typeof DevToolId>

export const DEV_TOOLS: Record<DevToolId, { command: string; name: string; description: string }> =
  {
    mise: {
      command: 'mise',
      name: 'mise',
      description:
        'Installe les versions de Node, Python, Java… du projet (.nvmrc, .python-version, mise.toml)',
    },
  }

/** Outil de développement sur le serveur : installé à la demande, comme les CLI des forges. */
export const DevTool = z.object({
  id: DevToolId,
  status: HarnessStatus,
  /** Version installée. */
  version: z.string().optional(),
  /** Version qu'installe cette version de Kanbrigade. */
  targetVersion: z.string(),
  /** Déjà présent sur le serveur, hors de Kanbrigade : rien à installer. */
  system: z.boolean(),
  /** Échec de la dernière installation. */
  error: z.string().optional(),
})
export type DevTool = z.infer<typeof DevTool>
