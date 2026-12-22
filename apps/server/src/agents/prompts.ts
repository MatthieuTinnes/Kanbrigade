import {
  chatColumns,
  columnTitle,
  DEFAULT_GIT_LANGUAGE,
  findColumn,
  slugify,
  ticketBranch,
  type AgentProfile,
  type AgentRun,
  type EventVariable,
  type GitSettings,
  type Locale,
  type Project,
  type Ticket,
} from '@kanbrigade/shared'
import { en } from './prompts/en.js'
import { fr } from './prompts/fr.js'
import type { ChatBoard, ChatCode, PromptTexts, RunTool } from './prompts/texts.js'

export type { ChatCode } from './prompts/texts.js'

const TEXTS: Record<Locale, PromptTexts> = { fr, en }

/** What a run's prompts need from its agent profile. */
export type PromptProfile = Pick<AgentProfile, 'id' | 'access' | 'tools' | 'git'>

/** Format and language of the commits and of the pull request, for the agents that push. */
function gitConventions(texts: PromptTexts, git: GitSettings, locale: Locale): string {
  const language = git.language || DEFAULT_GIT_LANGUAGE[locale]
  return texts.gitConventions(texts.commitFormats[git.commitFormat], language)
}

/** What a run is about and what is expected of it, for its tools and its prompts. */
type PromptRun = Pick<AgentRun, 'id' | 'mode' | 'subject' | 'ticketTitle' | 'automation'>

/**
 * Platform tools the agent gets, `ask_user` only in async mode, where the platform asks. An
 * automation gives those its expected result takes, and never touches the ticket itself.
 */
export function runTools(
  profile: PromptProfile,
  { mode, subject, automation }: Pick<PromptRun, 'mode' | 'subject' | 'automation'>,
): RunTool[] {
  const asks = profile.tools.includes('ask_user') && mode === 'async'
  if (!automation) {
    const own = profile.tools.filter((tool) => tool !== 'ask_user' || asks)
    return ['get_ticket', 'get_attachment', ...own]
  }
  const { output, pr, tickets } = automation
  const readsTickets = subject.kind === 'ticket' || tickets
  return [
    ...(pr ? (['get_pull_request'] as const) : []),
    ...(readsTickets ? (['get_ticket', 'get_attachment'] as const) : []),
    ...(tickets ? (['list_tickets', 'create_ticket'] as const) : []),
    ...(asks ? (['ask_user'] as const) : []),
    ...(output === 'newPr' ? (['set_pull_request'] as const) : []),
    ...(output === 'review' ? (['submit_review'] as const) : []),
  ]
}

/** The run is expected to push commits. */
const pushes = (profile: PromptProfile, { automation }: Pick<PromptRun, 'automation'>) =>
  automation ? ['newPr', 'push'].includes(automation.output) : profile.git

/**
 * System prompt of a run: common block with the profile's tools, role block, and the git
 * conventions for the profiles that push the branch.
 */
export function systemPrompt(
  profile: PromptProfile,
  run: Pick<PromptRun, 'mode' | 'subject' | 'automation'>,
  git: GitSettings,
  locale: Locale,
  rolePrompt: string,
): string {
  const texts = TEXTS[locale]
  const tools = runTools(profile, run)
    .map((tool) => `- ${texts.tools[tool]}`)
    .join(locale === 'fr' ? ' ;\n' : ';\n')
  const how = texts.questions[run.mode]
  const parts = [
    run.automation
      ? texts.automation(tools, how, run.subject.kind === 'ticket')
      : texts.common(tools, how),
  ]
  if (rolePrompt.trim()) parts.push(rolePrompt)
  if (pushes(profile, run)) parts.push(gitConventions(texts, git, locale))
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
  const opensPr = profile.git && !ticket.prUrl
  if (ticket.source?.kind === 'issue' && opensPr) {
    lines.push(texts.closesIssue(ticket.source.number))
  }
  if (profile.access !== 'read') lines.push(...toolLines(texts, profile, project, setupError))
  if (instructions?.trim()) lines.push('', texts.userInstructions(instructions.trim()))
  return lines.join('\n')
}

/** Branch of a run an automation asks a new pull request of. */
export const runBranch = (run: Pick<AgentRun, 'id' | 'ticketTitle'>) =>
  `kanbrigade/${slugify(run.ticketTitle).slice(0, 40).replace(/-+$/, '') || 'run'}-${run.id.toLowerCase()}`

/**
 * First message of a run an automation launched: where it works, what is expected of it, then
 * the event and the instructions (`automationRequest`).
 */
export function automationPrompt(
  profile: PromptProfile,
  project: Project,
  run: PromptRun,
  locale: Locale,
  request: string,
  setupError?: string,
): string {
  const texts = TEXTS[locale]
  const { output, pr, issue, tickets } = run.automation!
  const lines = pr
    ? [
        texts.pullRequest(pr.number, run.ticketTitle, pr.url, pr.base, project.name),
        texts.prBranch(pr.branch),
      ]
    : [texts.project(project.name, project.defaultBranch)]
  const tasks = texts.automationTasks
  if (output === 'newPr') {
    lines.push(tasks.newPr(runBranch(run), project.defaultBranch))
    if (issue) lines.push(texts.closesIssue(issue.number))
  } else if (output === 'push') lines.push(tasks.push(pr!.branch))
  else if (output === 'review') lines.push(tasks.review(pr!.base))
  else lines.push(tasks.report)
  if (tickets) lines.push(tasks.reportTickets(tickets.max))
  // No ticket carries an APK here.
  const tools = { ...profile, git: false }
  if (profile.access !== 'read') lines.push(...toolLines(texts, tools, project, setupError))
  return `${lines.join('\n')}\n\n${request}`
}

const MAX_VARIABLE = 20_000

const quoted = (text: string) =>
  text
    .split('\n')
    .map((line) => `> ${line}`.trimEnd())
    .join('\n')

interface TriggeringEvent {
  variables: Partial<Record<EventVariable, string>>
  trusted: boolean
}

function eventValue(event: TriggeringEvent, name: EventVariable): string {
  const text = event.variables[name]?.replaceAll('\r', '').trim() ?? ''
  return text.length > MAX_VARIABLE ? `${text.slice(0, MAX_VARIABLE)}…` : text
}

/** The instructions with the variables of the event, quoted when they are long. */
function filledInstructions(event: TriggeringEvent, instructions: string, locale: Locale): string {
  const names = Object.keys(TEXTS[locale].eventFields)
  return instructions.trim().replace(/\{\{\s*(\w+)\s*\}\}/g, (token, name: string) => {
    if (!names.includes(name)) return token
    const text = eventValue(event, name as EventVariable)
    return text.includes('\n') ? `\n${quoted(text)}\n` : text
  })
}

/**
 * What triggered an automation and what it asks for, as an agent gets it. The text of the event
 * is quoted line by line: it cannot pass for the instructions.
 */
export function automationRequest(
  event: TriggeringEvent,
  instructions: string,
  locale: Locale,
): string {
  const texts = TEXTS[locale]
  const value = (name: EventVariable) => eventValue(event, name)
  const names = Object.keys(texts.eventFields) as EventVariable[]
  const lines = names.flatMap((name) => {
    const text = value(name)
    if (!text) return []
    const label = texts.eventFields[name]
    return [text.includes('\n') ? `- ${label}:\n\n${quoted(text)}\n` : `- ${label}: ${text}`]
  })
  const filled = filledInstructions(event, instructions, locale)
  return [
    lines.length && texts.event(lines.join('\n').trimEnd(), !event.trusted),
    filled && texts.automationInstructions(filled),
  ]
    .filter(Boolean)
    .join('\n\n')
}

/**
 * The same as the body of a ticket, which people read too: the work first, then what it comes
 * from. The ticket already has the title, and its body ends with the link.
 */
export function automationTicket(
  event: TriggeringEvent,
  instructions: string,
  locale: Locale,
): string {
  const texts = TEXTS[locale]
  const names = Object.keys(texts.eventFields) as EventVariable[]
  const lines = names.flatMap((name) => {
    const text = name === 'title' || name === 'url' ? '' : eventValue(event, name)
    if (!text) return []
    const free = name === 'description' || name === 'comment' || text.includes('\n')
    return [`- ${texts.eventFields[name]}:${free ? `\n\n${quoted(text)}\n` : ` ${text}`}`]
  })
  return [
    filledInstructions(event, instructions, locale),
    lines.length && texts.ticketOrigin(lines.join('\n').trimEnd(), !event.trusted),
  ]
    .filter(Boolean)
    .join('\n\n')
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
