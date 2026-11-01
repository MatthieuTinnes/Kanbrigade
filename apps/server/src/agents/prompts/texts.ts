import type { AgentMode, CommitFormat, Project } from '@kanbrigade/shared'

/** Copy of a project's code read by the chat agent. */
export interface ChatCode {
  projectId: string
  name: string
  dir: string
  base: string
  commit: string
}

/** Every text of the agents' prompts, in one language. */
export interface PromptTexts {
  /** In sync mode, the user is in front of the CLI: questions are asked in the conversation. */
  questions: Record<AgentMode, { tool: string; how: string }>
  common(questions: { tool: string; how: string }): string
  commitFormats: Record<CommitFormat, string>
  gitConventions(format: string, language: string): string
  ticket(id: number, title: string, project: string): string
  branch(branch: string, base: string): string
  writeSpec: string
  prExists(url: string): string
  implement: string
  review(base: string): string
  userInstructions(text: string): string
  rework(comment: string): string
  setupFailed(output: string): string
  mise: string
  android: string
  androidApk: string
  resume(question: string, answer: string): string
  chatSystem(project: Project): string
  /** `at`: branch and short commit of the copy. */
  chatCited(codes: { code: ChatCode; at: string }[]): string
  chatNewCode(codes: { code: ChatCode; at: string }[]): string
  chatAttached(tickets: { id: number; title: string }[]): string
  chatUndone(changes: string[]): string
}
