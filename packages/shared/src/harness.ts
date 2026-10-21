import { z } from 'zod'

/** Harnais de code pris en charge : installés à la demande, pilotés par ACP. */
export const HarnessId = z.enum(['claude', 'codex', 'opencode', 'copilot'])
export type HarnessId = z.infer<typeof HarnessId>

export interface HarnessInfo {
  /** Nom court, dans les listes et les sélecteurs. */
  label: string
  /** Nom complet du produit. */
  name: string
  /** Initiale de l'avatar dans le fil d'une exécution. */
  avatar: string
  description: string
  /** Comment le harnais se connecte au fournisseur du modèle. */
  login: string
  docsUrl: string
}

export const HARNESSES: Record<HarnessId, HarnessInfo> = {
  claude: {
    label: 'Claude',
    name: 'Claude Code',
    avatar: 'C',
    description: 'L’agent de code d’Anthropic.',
    login: 'Compte Claude (Pro, Max, Team) ou clé d’API Anthropic.',
    docsUrl: 'https://code.claude.com/docs',
  },
  codex: {
    label: 'Codex',
    name: 'Codex CLI',
    avatar: 'X',
    description: 'L’agent de code d’OpenAI.',
    login: 'Compte ChatGPT ou clé d’API OpenAI.',
    docsUrl: 'https://developers.openai.com/codex/cli',
  },
  opencode: {
    label: 'OpenCode',
    name: 'OpenCode',
    avatar: 'O',
    description: 'Agent de code open source, compatible avec de nombreux fournisseurs de modèles.',
    login: 'Le fournisseur de votre choix (modèles gratuits OpenCode Zen sans connexion).',
    docsUrl: 'https://opencode.ai/docs',
  },
  copilot: {
    label: 'Copilot',
    name: 'GitHub Copilot CLI',
    avatar: 'G',
    description: 'L’agent de code de GitHub.',
    login: 'Compte GitHub avec un abonnement Copilot.',
    docsUrl: 'https://docs.github.com/copilot/how-tos/copilot-cli',
  },
}

export const HarnessStatus = z.enum(['absent', 'installing', 'ready', 'error'])
export type HarnessStatus = z.infer<typeof HarnessStatus>

/** État d'un harnais du catalogue sur le serveur. */
export const Harness = z.object({
  id: HarnessId,
  status: HarnessStatus,
  /** Version installée (celle des paquets du harnais). */
  version: z.string().optional(),
  /** Version que cette version de Kanbrigade sait piloter. */
  targetVersion: z.string(),
  /** Place occupée sur le disque, en octets. */
  sizeBytes: z.number().optional(),
  /** Échec de la dernière installation. */
  error: z.string().optional(),
})
export type Harness = z.infer<typeof Harness>

/** Modèle proposé par un harnais (le modèle par défaut correspond à un réglage vide). */
export const AgentModel = z.object({
  value: z.string(),
  label: z.string(),
  description: z.string().optional(),
})
export type AgentModel = z.infer<typeof AgentModel>

/** Modèles des harnais installés ; liste vide si le harnais n'a pas pu être interrogé. */
export const AgentModels = z.partialRecord(HarnessId, z.array(AgentModel))
export type AgentModels = z.infer<typeof AgentModels>

/** Connexion du harnais au fournisseur, vérifiée en ouvrant une session. */
export const HarnessCheck = z.object({
  authenticated: z.boolean(),
  error: z.string().optional(),
  models: z.array(AgentModel),
})
export type HarnessCheck = z.infer<typeof HarnessCheck>
