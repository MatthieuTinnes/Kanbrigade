import type { AgentKind, AgentMode, AgentRole, Ticket } from '@kanbrigade/shared'

export interface AgentRunRequest {
  runId: string
  ticket: Ticket
  role: AgentRole
  mode: AgentMode
  /** Worktree Git dédié au ticket (`ticket/<id>-<slug>`). */
  workdir: string
  /** Session à reprendre après une pause (`defer`). */
  resumeSessionId?: string
}

export interface AgentRunHandle {
  readonly runId: string
  /** Réponse de l'utilisateur à une question de l'agent. */
  answer(questionId: string, answer: string): Promise<void>
  cancel(): Promise<void>
  /** Se résout à la fin de l'exécution (succès, échec ou pause). */
  done: Promise<{ status: 'succeeded' | 'failed' | 'paused'; sessionId?: string }>
}

/**
 * Pilotage d'un agent de code. Implémentations prévues : Claude (Claude Agent SDK,
 * `canUseTool` pour `AskUserQuestion`) et Codex (SDK TypeScript ou `codex exec --json`).
 * Le mode synchrone passe par node-pty + tmux, diffusé vers xterm.js.
 */
export interface AgentRunner {
  readonly kind: AgentKind
  start(request: AgentRunRequest): Promise<AgentRunHandle>
}
