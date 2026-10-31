import type {
  AgentKind,
  AgentRun,
  GitSettings,
  Locale,
  Project,
  QuestionOption,
  RunEventKind,
  Ticket,
} from '@kanbrigade/shared'

export interface AskInput {
  question: string
  header?: string
  options: QuestionOption[]
  multiSelect: boolean
}

export interface AgentRunContext {
  run: AgentRun
  project: Project
  ticket: Ticket
  /** Worktree du ticket. */
  workdir: string
  /** Clone principal : le worktree y garde son dossier `.git`. */
  repoDir: string
  /** Environnement de l'agent : PATH, git et outils qu'active le projet (mise, SDK Android). */
  env: Record<string, string>
  /** Prompt initial, ou la réponse à transmettre quand on reprend une session. */
  prompt: string
  systemPrompt: string
  /** URL du serveur MCP de la plateforme, propre à cette exécution. */
  mcpUrl: string
  model?: string
  /** Identité et conventions git du projet, complétées par les réglages de l'application. */
  git: GitSettings
  /** Language of the agent's prompts, read from the settings when the run started. */
  locale: Locale
  /** Session ACP de l'agent à reprendre. */
  resumeSessionId?: string
  signal: AbortSignal
  emit(kind: RunEventKind, text: string, tool?: string): void
  setSessionId(id: string): void
  /** Coût cumulé estimé par le harnais, enregistré au fil de l'exécution. */
  setCost(usd: number): void
  /** Pose une question à l'utilisateur ; se résout avec sa réponse. */
  ask(input: AskInput): Promise<string>
  /**
   * Questions posées par l'outil MCP `ask_user` depuis le dernier appel : attend leurs
   * réponses, à envoyer à l'agent au tour suivant. Vide s'il n'y en a pas.
   */
  deferredAnswers(): Promise<{ question: string; answer: string }[]>
}

export interface AgentRunResult {
  summary: string
  costUsd?: number
}

/**
 * Pilotage asynchrone d'un agent de code (par ACP). Le mode synchrone
 * (CLI dans tmux) est géré à part par `TmuxSessions`.
 */
export interface AgentRunner {
  readonly kind: AgentKind
  /** Le harnais est installé ; absent : toujours prêt. */
  isReady?(): boolean
  run(ctx: AgentRunContext): Promise<AgentRunResult>
}

/** Première ligne non vide d'un texte, raccourcie pour les listes. */
export function firstLine(text: string, max = 160): string {
  const line =
    text
      .split('\n')
      .find((l) => l.trim())
      ?.trim() ?? ''
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}
