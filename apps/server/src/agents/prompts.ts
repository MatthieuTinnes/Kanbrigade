import {
  DEFAULT_ROLE_PROMPTS,
  ticketBranch,
  type AgentMode,
  type AgentRole,
  type GitSettings,
  type Locale,
  type Project,
  type Ticket,
} from '@kanbrigade/shared'
import { en } from './prompts/en.js'
import { fr } from './prompts/fr.js'
import type { ChatCode, PromptTexts } from './prompts/texts.js'

export type { ChatCode } from './prompts/texts.js'

const TEXTS: Record<Locale, PromptTexts> = { fr, en }

/** Format and language of the commits and of the pull request, for the dev agent. */
function gitConventions(texts: PromptTexts, git: GitSettings): string {
  return texts.gitConventions(texts.commitFormats[git.commitFormat], git.language)
}

/** System prompt of a run: common block, role block (custom or default), git conventions for dev. */
export function systemPrompt(
  role: AgentRole,
  mode: AgentMode,
  git: GitSettings,
  locale: Locale,
  rolePrompt: string = DEFAULT_ROLE_PROMPTS[locale][role],
): string {
  const texts = TEXTS[locale]
  const parts = [texts.common(texts.questions[mode]), rolePrompt]
  if (role === 'dev') parts.push(gitConventions(texts, git))
  return parts.join('\n\n')
}

export function initialPrompt(
  role: AgentRole,
  project: Project,
  ticket: Ticket,
  locale: Locale,
  instructions?: string,
  /** End of the output of the project's tools setup, if it failed before the agent. */
  setupError?: string,
): string {
  const texts = TEXTS[locale]
  const lines = [
    texts.ticket(ticket.id, ticket.title, project.name),
    texts.branch(ticket.branch ?? ticketBranch(ticket), project.defaultBranch),
  ]
  if (role === 'spec') lines.push(texts.writeSpec)
  if (role === 'dev' && ticket.prUrl) lines.push(texts.prExists(ticket.prUrl))
  else if (role === 'dev') lines.push(texts.implement)
  if (role === 'review') lines.push(texts.review(project.defaultBranch))
  if (role !== 'spec') lines.push(...toolLines(texts, role, project, setupError))
  if (instructions?.trim()) lines.push('', texts.userInstructions(instructions.trim()))
  return lines.join('\n')
}

/** Instructions of the dev agent when the user sends the ticket back from review. */
export function reworkInstructions(comment: string, locale: Locale): string {
  return TEXTS[locale].rework(comment.trim())
}

/** Tools the project enables, for the agents that run code. */
function toolLines(
  texts: PromptTexts,
  role: AgentRole,
  project: Project,
  setupError?: string,
): string[] {
  const lines: string[] = []
  if (setupError) lines.push(texts.setupFailed(setupError))
  if (project.mise) lines.push(texts.mise)
  if (project.android) {
    lines.push(texts.android)
    if (role === 'dev') lines.push(texts.androidApk)
  }
  return lines.length ? ['', ...lines] : []
}

/** First message of a fresh session: the role and its rules come before the request. */
export function firstMessage(systemPrompt: string, prompt: string): string {
  return `${systemPrompt}\n\n---\n\n${prompt}`
}

export function resumePrompt(question: string, answer: string, locale: Locale): string {
  return TEXTS[locale].resume(question, answer)
}

/** System prompt of the chat agent: it prepares features with the user and writes the tickets. */
export function chatSystemPrompt(project: Project, locale: Locale): string {
  return TEXTS[locale].chatSystem(project)
}

/** What goes with a message of the user to the chat agent. */
export interface ChatPromptContext {
  /** Tickets attached (open ticket, `#12`). */
  attached: Pick<Ticket, 'id' | 'title'>[]
  /** Projects cited for the first time in this message. */
  cited: ChatCode[]
  /** Copies whose code moved since the agent's last turn. */
  newCode: ChatCode[]
  /** Changes the user undid since the agent's last turn. */
  undone: string[]
}

/** A message of the user to the chat agent, with what it needs to know since its last turn. */
export function chatPrompt(text: string, ctx: ChatPromptContext, locale: Locale): string {
  const texts = TEXTS[locale]
  const parts = [text.trim()]
  const withAt = (code: ChatCode) => ({ code, at: `${code.base} (${code.commit.slice(0, 7)})` })
  if (ctx.cited.length) parts.push(texts.chatCited(ctx.cited.map(withAt)))
  if (ctx.newCode.length) parts.push(texts.chatNewCode(ctx.newCode.map(withAt)))
  if (ctx.attached.length) parts.push(texts.chatAttached(ctx.attached))
  if (ctx.undone.length) parts.push(texts.chatUndone(ctx.undone))
  return parts.join('\n\n')
}
