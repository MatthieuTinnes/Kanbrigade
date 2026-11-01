import { z } from 'zod'

/** Supported coding harnesses: installed on demand, driven over ACP. */
export const HarnessId = z.enum(['claude', 'codex', 'opencode', 'copilot'])
export type HarnessId = z.infer<typeof HarnessId>

export interface HarnessInfo {
  /** Short name, in lists and pickers. */
  label: string
  /** Full product name. */
  name: string
  /** Avatar initial in the thread of a run. */
  avatar: string
  description: string
  /** How the harness logs in to the model provider. */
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

/** State of a catalog harness on the server. */
export const Harness = z.object({
  id: HarnessId,
  status: HarnessStatus,
  /** Installed version (that of the harness's packages). */
  version: z.string().optional(),
  /** Version this version of Kanbrigade knows how to drive. */
  targetVersion: z.string(),
  /** Disk space used, in bytes. */
  sizeBytes: z.number().optional(),
  /** Failure of the last install. */
  error: z.string().optional(),
})
export type Harness = z.infer<typeof Harness>

/** Model offered by a harness (the default model matches an empty setting). */
export const AgentModel = z.object({
  value: z.string(),
  label: z.string(),
  description: z.string().optional(),
})
export type AgentModel = z.infer<typeof AgentModel>

/** Models of the installed harnesses; empty list if the harness could not be queried. */
export const AgentModels = z.partialRecord(HarnessId, z.array(AgentModel))
export type AgentModels = z.infer<typeof AgentModels>

/** Login of the harness to the provider, checked by opening a session. */
export const HarnessCheck = z.object({
  authenticated: z.boolean(),
  error: z.string().optional(),
  models: z.array(AgentModel),
})
export type HarnessCheck = z.infer<typeof HarnessCheck>
