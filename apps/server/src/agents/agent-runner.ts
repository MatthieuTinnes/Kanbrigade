import type {
  AgentKind,
  AgentRun,
  EffortLevel,
  GitSettings,
  Locale,
  McpServerConfig,
  Project,
  QuestionOption,
  RepoAccess,
  RunEventKind,
  Ticket,
  TokenUsage,
} from '@kanbrigade/shared'

export interface AskInput {
  question: string
  header?: string
  options: QuestionOption[]
  multiSelect: boolean
}

export interface AgentRunContext {
  run: AgentRun
  /** What the run's agent profile may do to the repository. */
  access: RepoAccess
  project: Project
  /** Ticket of the run; absent when an automation launched it without one. */
  ticket?: Ticket
  /** Worktree of the ticket, of the pull request, or of the run. */
  workdir: string
  /** Main clone: the worktree keeps its `.git` folder there. */
  repoDir: string
  /** Environment of the agent: PATH, git and the tools the project enables (mise, Android SDK). */
  env: Record<string, string>
  /** Initial prompt, or the answer to pass on when resuming a session. */
  prompt: string
  systemPrompt: string
  /** URL of the platform MCP server, specific to this run. */
  mcpUrl: string
  /** External MCP servers the project enables for the run's profile. */
  mcpServers: McpServerConfig[]
  model?: string
  /** Reasoning effort, a level the harness takes; absent: the model's default. */
  effort?: EffortLevel
  /** Git identity and conventions of the project, completed by the application settings. */
  git: GitSettings
  /** Language of the agent's prompts, read from the settings when the run started. */
  locale: Locale
  /** ACP session of the agent to resume. */
  resumeSessionId?: string
  signal: AbortSignal
  emit(kind: RunEventKind, text: string, tool?: string): void
  setSessionId(id: string): void
  /** Cumulative cost estimated by the harness, recorded as the run goes. */
  setCost(usd: number): void
  /** Tokens of one turn, added to the run's totals. */
  addUsage(usage: TokenUsage): void
  /** Asks the user a question; resolves with their answer. */
  ask(input: AskInput): Promise<string>
  /**
   * Questions asked through the `ask_user` MCP tool since the last call: waits for their
   * answers, to send to the agent on the next turn. Empty if there are none.
   */
  deferredAnswers(): Promise<{ question: string; answer: string }[]>
}

export interface AgentRunResult {
  summary: string
  /** Last message of the agent in full: the report an automation asks for. */
  report?: string
  costUsd?: number
}

/**
 * Asynchronous driving of a coding agent (over ACP). The sync mode
 * (CLI in tmux) is handled separately by `TmuxSessions`.
 */
export interface AgentRunner {
  readonly kind: AgentKind
  /** The harness is installed; absent: always ready. */
  isReady?(): boolean
  run(ctx: AgentRunContext): Promise<AgentRunResult>
}

/** First non-empty line of a text, shortened for lists. */
export function firstLine(text: string, max = 160): string {
  const line =
    text
      .split('\n')
      .find((l) => l.trim())
      ?.trim() ?? ''
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}
