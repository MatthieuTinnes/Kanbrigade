import type {
  AgentMode,
  CommitFormat,
  EventVariable,
  PlatformTool,
  Project,
} from '@kanbrigade/shared'

/** Tools of the platform MCP server a run may get. */
export type RunTool =
  | 'get_ticket'
  | 'get_attachment'
  | 'get_pull_request'
  | 'list_tickets'
  | 'create_ticket'
  | PlatformTool

/** Copy of a project's code read by the chat agent. */
export interface ChatCode {
  projectId: string
  name: string
  dir: string
  base: string
  commit: string
}

/** The board as the chat agent sees it, column titles in order. */
export interface ChatBoard {
  columns: string[]
  /** Columns the chat agent may put tickets in. */
  open: string[]
  /** Where `create_ticket` puts a ticket without status. */
  defaultColumn?: string
}

/** Every text of the agents' prompts, in one language. */
export interface PromptTexts {
  /** In sync mode, the user is in front of the CLI: questions are asked in the conversation. */
  questions: Record<AgentMode, string>
  /** One line per tool of the platform MCP server, in the list of the common block. */
  tools: Record<RunTool, string>
  /** `tools`: the lines of the tools the agent gets, already joined. */
  common(tools: string, how: string): string
  /** Common block of a run an automation launched; `ticketed`: it belongs to a ticket too. */
  automation(tools: string, how: string, ticketed: boolean): string
  commitFormats: Record<CommitFormat, string>
  gitConventions(format: string, language: string): string
  ticket(id: number, title: string, project: string): string
  branch(branch: string, base: string): string
  writeSpec: string
  prExists(url: string): string
  implement: string
  /** Profile that pushes the ticket's branch without opening the pull request. */
  pushBranch: string
  /** Any other profile: its role block says what to do. */
  work: string
  review(base: string): string
  /** Ticket or event that comes from an issue: the pull request closes it. */
  closesIssue(number: number): string
  /** Tasks of the runs an automation launches, by what it expects of them. */
  automationTasks: {
    report: string
    reportTickets(max: number): string
    newPr(branch: string, base: string): string
    push(branch: string): string
    review(base: string): string
  }
  pullRequest(number: number, title: string, url: string, base: string, project: string): string
  /** `head`: the branch, checked out at its latest commit. */
  prBranch(head: string): string
  project(name: string, branch: string): string
  /** What triggered the run: `external`, anyone may have written it. */
  event(lines: string, external: boolean): string
  eventFields: Record<EventVariable, string>
  /** In a ticket, what it was created from: `external`, anyone may have written it. */
  ticketOrigin(lines: string, external: boolean): string
  /** Instructions of an automation. */
  automationInstructions(text: string): string
  userInstructions(text: string): string
  rework(comment: string): string
  setupFailed(output: string): string
  mise: string
  android: string
  androidApk: string
  resume(question: string, answer: string): string
  chatSystem(project: Project, board: ChatBoard): string
  /** `at`: branch and short commit of the copy. */
  chatCited(codes: { code: ChatCode; at: string }[]): string
  chatNewCode(codes: { code: ChatCode; at: string }[]): string
  chatAttached(tickets: { id: number; title: string }[]): string
  chatUndone(changes: string[]): string
}
