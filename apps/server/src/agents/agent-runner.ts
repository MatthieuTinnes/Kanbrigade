import type {
  AgentKind,
  AgentRole,
  AgentRun,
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
  /** Prompt initial, ou la réponse à transmettre quand on reprend une session. */
  prompt: string
  systemPrompt: string
  /** URL du serveur MCP de la plateforme, propre à cette exécution. */
  mcpUrl: string
  model?: string
  /** Session de l'agent à reprendre (Claude : session, Codex : thread). */
  resumeSessionId?: string
  signal: AbortSignal
  emit(kind: RunEventKind, text: string, tool?: string): void
  setSessionId(id: string): void
  /** Pose une question à l'utilisateur ; se résout avec sa réponse. */
  ask(input: AskInput): Promise<string>
}

export interface AgentRunResult {
  summary: string
  costUsd?: number
}

/**
 * Pilotage asynchrone d'un agent de code par son SDK. Le mode synchrone
 * (CLI dans tmux) est géré à part par `TmuxSessions`.
 */
export interface AgentRunner {
  readonly kind: AgentKind
  run(ctx: AgentRunContext): Promise<AgentRunResult>
}

export const READ_ONLY_ROLES: readonly AgentRole[] = ['spec']

/** Première ligne non vide d'un texte, raccourcie pour les listes. */
export function firstLine(text: string, max = 160): string {
  const line =
    text
      .split('\n')
      .find((l) => l.trim())
      ?.trim() ?? ''
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}
