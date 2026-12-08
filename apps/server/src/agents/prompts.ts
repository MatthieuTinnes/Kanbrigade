import {
  chatColumns,
  columnTitle,
  DEFAULT_GIT_LANGUAGE,
  findColumn,
  ticketBranch,
  type AgentMode,
  type AgentProfile,
  type GitSettings,
  type Locale,
  type Project,
  type Ticket,
} from '@kanbrigade/shared'
import { en } from './prompts/en.js'
import { fr } from './prompts/fr.js'
import type { ChatBoard, ChatCode, PromptTexts } from './prompts/texts.js'

export type { ChatCode } from './prompts/texts.js'

const TEXTS: Record<Locale, PromptTexts> = { fr, en }

/** What a run's prompts need from its agent profile. */
export type PromptProfile = Pick<AgentProfile, 'id' | 'access' | 'tools' | 'git'>

/** Format and language of the commits and of the pull request, for the agents that push. */
function gitConventions(texts: PromptTexts, git: GitSettings, locale: Locale): string {
  const language = git.language || DEFAULT_GIT_LANGUAGE[locale]
  return texts.gitConventions(texts.commitFormats[git.commitFormat], language)
}

/** Platform tools the agent gets: `ask_user` only in async mode, where the platform asks. */
export function profileTools(profile: PromptProfile, mode: AgentMode) {
  return profile.tools.filter((tool) => tool !== 'ask_user' || mode === 'async')
}

/**
 * System prompt of a run: common block with the profile's tools, role block, and the git
 * conventions for the profiles that push the branch.
 */
export function systemPrompt(
  profile: PromptProfile,
  mode: AgentMode,
  git: GitSettings,
  locale: Locale,
  rolePrompt: string,
): string {
  const texts = TEXTS[locale]
  const tools = (['get_ticket', 'get_attachment', ...profileTools(profile, mode)] as const)
    .map((tool) => `- ${texts.tools[tool]}`)
    .join(locale === 'fr' ? ' ;\n' : ';\n')
  const parts = [texts.common(tools, texts.questions[mode])]
  if (rolePrompt.trim()) parts.push(rolePrompt)
  if (profile.git) parts.push(gitConventions(texts, git, locale))
  return parts.join('\n\n')
}

/** What the agent is asked to do with the ticket, from what its profile can do. */
function task(texts: PromptTexts, profile: PromptProfile, project: Project, ticket: Ticket) {
  if (profile.tools.includes('submit_review')) return texts.review(project.defaultBranch)
  if (ticket.prUrl && profile.git) return texts.prExists(ticket.prUrl)
  if (profile.tools.includes('set_pull_request')) return texts.implement
  if (profile.git) return texts.pushBranch
  if (profile.id === 'spec') return texts.writeSpec
  return texts.work
}

export function initialPrompt(
  profile: PromptProfile,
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
    task(texts, profile, project, ticket),
  ]
  if (profile.access !== 'read') lines.push(...toolLines(texts, profile, project, setupError))
  if (instructions?.trim()) lines.push('', texts.userInstructions(instructions.trim()))
  return lines.join('\n')
}

/** Instructions of the agent a ticket is sent back to, with the review's remarks. */
export function reworkInstructions(comment: string, locale: Locale): string {
  return TEXTS[locale].rework(comment.trim())
}

/** Tools the project enables, for the agents that run code. */
function toolLines(
  texts: PromptTexts,
  profile: PromptProfile,
  project: Project,
  setupError?: string,
): string[] {
  const lines: string[] = []
  if (setupError) lines.push(texts.setupFailed(setupError))
  if (project.mise) lines.push(texts.mise)
  if (project.android) {
    lines.push(texts.android)
    if (profile.git) lines.push(texts.androidApk)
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
  const { workflow } = project
  const title = (id: string) => {
    const column = findColumn(workflow, id)
    return column ? columnTitle(column, locale) : id
  }
  const open = chatColumns(workflow)
  const board: ChatBoard = {
    columns: workflow.columns.map((c) => columnTitle(c, locale)),
    open: open.map((c) => columnTitle(c, locale)),
    defaultColumn: open.length ? title(chatDefaultColumn(project)!) : undefined,
  }
  return TEXTS[locale].chatSystem(project, board)
}

/** Where the chat agent creates a ticket without status: the entry if open to it, else the first. */
export function chatDefaultColumn(project: Project): string | undefined {
  const open = chatColumns(project.workflow)
  return open.find((c) => c.id === project.workflow.entry)?.id ?? open[0]?.id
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
