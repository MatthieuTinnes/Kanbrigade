import {
  AgentModels,
  AgentQuestion,
  AgentRun,
  ApiError,
  AuthSession,
  Automation,
  AutomationExecution,
  AutomationExecutionDetail,
  AutomationPreview,
  AutomationSettings,
  AutomationStatus,
  JournalEntry,
  ProjectAutomations,
  type AutomationInput,
  type AutomationPreviewBody,
  type UpdateAutomationSettingsBody,
  ChatEvent,
  Conversation,
  ConversationMatch,
  DevApk,
  DevTool,
  ForgeCli,
  ForgeRepositories,
  ForgeTokenStatus,
  Harness,
  Preview,
  HarnessCheck,
  GitSkillScan,
  Skill,
  SkillDetail,
  CleanupResult,
  StorageScan,
  SystemReport,
  LoginSession,
  LogoutResult,
  NotificationWebhook,
  ProjectSummary,
  Project,
  PublicSettings,
  PushDevice,
  PushKey,
  PushTestResult,
  Review,
  RunEvent,
  Ticket,
  TicketAttachment,
  TicketDiff,
  TicketForgeStatus,
  TransitionResult,
  type AnswerChatQuestionBody,
  type AnswerQuestionBody,
  type AgentRunStatus,
  type CreateConversationBody,
  type CreateProjectBody,
  type CreateRepositoryBody,
  type CreateTicketBody,
  type DevToolId,
  type ForgeKind,
  type GitSkillsBody,
  type ImportGitSkillsBody,
  type HarnessId,
  type NotificationWebhookBody,
  type SendChatMessageBody,
  type UpdateConversationBody,
  type StartRunBody,
  type TransitionBody,
  type UpdateProjectBody,
  type PushSubscriptionBody,
  type UpdateSettingsBody,
  type UpdateTicketBody,
  UsageStats,
  UserSummary,
  type UpdateUserBody,
} from '@kanbrigade/shared'
import { z, type ZodType } from 'zod'
import { errorText } from '@/lib/errors'

/** The API's error in the interface's language: from its code, else its English text. */
function apiErrorText(body: ApiError): string {
  return body.code ? errorText({ code: body.code, params: body.params }, body.error) : body.error
}

class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

async function request<T>(schema: ZodType<T>, path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    // FormData sets its own multipart content type, with the boundary.
    headers: typeof init?.body === 'string' ? { 'content-type': 'application/json' } : undefined,
  })
  // The session ended (expired, closed elsewhere): the login screen takes over.
  if (response.status === 401 && !path.startsWith('/auth/')) window.location.reload()
  if (!response.ok) {
    const body = ApiError.safeParse(await response.json().catch(() => undefined))
    throw new RequestError(
      response.status,
      body.success ? apiErrorText(body.data) : response.statusText,
    )
  }
  return schema.parse(response.status === 204 ? null : await response.json())
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
})

const ticketPath = (projectId: string, id?: number) =>
  `/projects/${encodeURIComponent(projectId)}/tickets${id === undefined ? '' : `/${id}`}`

const attachmentPath = (projectId: string, id: number, name: string) =>
  `${ticketPath(projectId, id)}/attachments/${encodeURIComponent(name)}`

const automationsPath = (projectId: string, rest = '') =>
  `/projects/${encodeURIComponent(projectId)}/automations${rest}`

/** What the buttons of an execution do. */
export type ExecutionAction = 'approve' | 'reject' | 'stop' | 'retry'

export const api = {
  // Automations of every project, then of one
  automationsOverview: () => request(z.array(ProjectAutomations), '/automations'),
  openExecutions: () => request(z.array(AutomationExecution), '/automations/executions'),
  automations: (projectId: string) => request(z.array(Automation), automationsPath(projectId)),
  createAutomation: (projectId: string, body: AutomationInput) =>
    request(Automation, automationsPath(projectId), json('POST', body)),
  updateAutomation: (projectId: string, id: string, body: AutomationInput) =>
    request(Automation, automationsPath(projectId, `/${id}`), json('PUT', body)),
  enableAutomation: (projectId: string, id: string, enabled: boolean) =>
    request(Automation, automationsPath(projectId, `/${id}`), json('PATCH', { enabled })),
  deleteAutomation: (projectId: string, id: string) =>
    request(z.null(), automationsPath(projectId, `/${id}`), { method: 'DELETE' }),
  launchAutomation: (projectId: string, id: string, key?: string) =>
    request(AutomationExecution, automationsPath(projectId, `/${id}/run`), json('POST', { key })),
  previewAutomation: (projectId: string, body: AutomationPreviewBody) =>
    request(AutomationPreview, automationsPath(projectId, '/preview'), json('POST', body)),
  automationSettings: (projectId: string) =>
    request(AutomationSettings, automationsPath(projectId, '/settings')),
  updateAutomationSettings: (projectId: string, body: UpdateAutomationSettingsBody) =>
    request(AutomationSettings, automationsPath(projectId, '/settings'), json('PATCH', body)),
  automationStatus: (projectId: string) =>
    request(AutomationStatus, automationsPath(projectId, '/status')),
  pollAutomations: (projectId: string) =>
    request(AutomationStatus, automationsPath(projectId, '/poll'), { method: 'POST' }),
  executions: (projectId: string) =>
    request(z.array(AutomationExecution), automationsPath(projectId, '/executions')),
  execution: (projectId: string, id: string) =>
    request(AutomationExecutionDetail, automationsPath(projectId, `/executions/${id}`)),
  executionAction: (projectId: string, id: string, action: ExecutionAction) =>
    request(AutomationExecution, automationsPath(projectId, `/executions/${id}/${action}`), {
      method: 'POST',
    }),
  automationJournal: (projectId: string) =>
    request(z.array(JournalEntry), automationsPath(projectId, '/journal')),
  launchJournalEntry: (projectId: string, id: number) =>
    request(AutomationExecution, automationsPath(projectId, `/journal/${id}/run`), {
      method: 'POST',
    }),

  // Authentication: SSO login of the multi-user mode
  session: () => request(AuthSession, '/auth/session'),
  logout: () => request(LogoutResult, '/auth/logout', { method: 'POST' }),
  /** Address of the SSO login, back to `redirect` (a path of the interface) afterwards. */
  loginUrl: (redirect: string) => `/api/auth/login?redirect=${encodeURIComponent(redirect)}`,

  // Users (administrators)
  listUsers: () => request(z.array(UserSummary), '/users'),
  updateUser: (id: string, body: UpdateUserBody) =>
    request(UserSummary, `/users/${encodeURIComponent(id)}`, json('PATCH', body)),
  deleteUser: (id: string) =>
    request(z.null(), `/users/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // System: disk space, tools, activity
  system: () => request(SystemReport, '/system'),
  scanSystem: () => request(StorageScan, '/system/scan', { method: 'POST' }),
  cleanProject: (projectId: string) =>
    request(CleanupResult, `/system/projects/${encodeURIComponent(projectId)}/cleanup`, {
      method: 'POST',
    }),

  // Usage: tokens and cost of the runs and the chat
  usage: (query: { from?: string; to?: string; projectId?: string; tz?: number } = {}) => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params.set(key, String(value))
    }
    return request(UsageStats, `/usage?${params}`)
  },

  // Projects
  listProjects: () => request(z.array(ProjectSummary), '/projects'),
  createProject: (body: CreateProjectBody) => request(Project, '/projects', json('POST', body)),
  createRepository: (body: CreateRepositoryBody) =>
    request(Project, '/projects/repository', json('POST', body)),
  updateProject: (id: string, body: UpdateProjectBody) =>
    request(Project, `/projects/${encodeURIComponent(id)}`, json('PATCH', body)),
  deleteProject: (id: string) =>
    request(z.null(), `/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Tickets
  listTickets: (projectId: string) => request(z.array(Ticket), ticketPath(projectId)),
  getTicket: (projectId: string, id: number) => request(Ticket, ticketPath(projectId, id)),
  createTicket: (projectId: string, body: CreateTicketBody) =>
    request(Ticket, ticketPath(projectId), json('POST', body)),
  updateTicket: (projectId: string, id: number, body: UpdateTicketBody) =>
    request(Ticket, ticketPath(projectId, id), json('PATCH', body)),
  archiveTicket: (projectId: string, id: number) =>
    request(Ticket, `${ticketPath(projectId, id)}/archive`, { method: 'POST' }),
  unarchiveTicket: (projectId: string, id: number) =>
    request(Ticket, `${ticketPath(projectId, id)}/unarchive`, { method: 'POST' }),
  deleteTicket: (projectId: string, id: number) =>
    request(z.null(), ticketPath(projectId, id), { method: 'DELETE' }),
  ticketRuns: (projectId: string, id: number) =>
    request(z.array(AgentRun), `${ticketPath(projectId, id)}/runs`),
  ticketReviews: (projectId: string, id: number) =>
    request(z.array(Review), `${ticketPath(projectId, id)}/reviews`),
  ticketDiff: (projectId: string, id: number) =>
    request(TicketDiff, `${ticketPath(projectId, id)}/diff`),
  startRun: (projectId: string, id: number, body: StartRunBody) =>
    request(AgentRun, `${ticketPath(projectId, id)}/runs`, json('POST', body)),
  transitionTicket: (projectId: string, id: number, body: TransitionBody) =>
    request(TransitionResult, `${ticketPath(projectId, id)}/transition`, json('POST', body)),
  uploadAttachments: (projectId: string, id: number, files: File[]) => {
    const body = new FormData()
    for (const file of files) body.append('files', file, file.name)
    return request(z.array(TicketAttachment), `${ticketPath(projectId, id)}/attachments`, {
      method: 'POST',
      body,
    })
  },
  deleteAttachment: (projectId: string, id: number, name: string) =>
    request(z.null(), attachmentPath(projectId, id, name), { method: 'DELETE' }),
  /** URL of an attachment, for `<img src>`, links and the markdown body. */
  attachmentUrl: (projectId: string, id: number, name: string) =>
    `/api${attachmentPath(projectId, id, name)}`,

  // Forges: PRs, CI and APKs
  forgeStatuses: (projectId?: string) =>
    request(
      z.array(TicketForgeStatus),
      `/forge${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`,
    ),
  forgeRepositories: () => request(ForgeRepositories, '/forge/repositories'),
  devApks: (projectId?: string) =>
    request(
      z.array(DevApk),
      `/dev-apks${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`,
    ),
  refreshForge: (projectId: string, id: number) =>
    request(TicketForgeStatus, `${ticketPath(projectId, id)}/forge/refresh`, { method: 'POST' }),

  // Previews
  listPreviews: () => request(z.array(Preview), '/previews'),
  startPreview: (projectId: string, id: number) =>
    request(Preview, `${ticketPath(projectId, id)}/preview`, { method: 'POST' }),
  stopPreview: (projectId: string, id: number) =>
    request(Preview, `${ticketPath(projectId, id)}/preview`, { method: 'DELETE' }),

  // Runs
  listRuns: (filter: { projectId?: string; status?: AgentRunStatus[] } = {}) => {
    const params = new URLSearchParams()
    if (filter.projectId) params.set('projectId', filter.projectId)
    if (filter.status) params.set('status', filter.status.join(','))
    return request(z.array(AgentRun), `/runs?${params}`)
  },
  getRun: (id: string) => request(AgentRun, `/runs/${id}`),
  runEvents: (id: string) => request(z.array(RunEvent), `/runs/${id}/events`),
  runQuestions: (id: string) => request(z.array(AgentQuestion), `/runs/${id}/questions`),
  runReview: (id: string) => request(Review.nullable(), `/runs/${id}/review`),
  cancelRun: (id: string) => request(AgentRun, `/runs/${id}/cancel`, { method: 'POST' }),
  runLog: (id: string) => request(z.object({ text: z.string() }), `/runs/${id}/log`),
  sendInput: (id: string, text: string) =>
    request(z.null(), `/runs/${id}/input`, json('POST', { text })),

  // Chat agent
  listAllConversations: () => request(z.array(Conversation), '/conversations'),
  searchAllConversations: (q: string) =>
    request(z.array(ConversationMatch), `/conversations/search?${new URLSearchParams({ q })}`),
  listConversations: (projectId: string) =>
    request(z.array(Conversation), `/projects/${encodeURIComponent(projectId)}/conversations`),
  createConversation: (projectId: string, body: CreateConversationBody = {}) =>
    request(
      Conversation,
      `/projects/${encodeURIComponent(projectId)}/conversations`,
      json('POST', body),
    ),
  searchConversations: (projectId: string, q: string) =>
    request(
      z.array(ConversationMatch),
      `/projects/${encodeURIComponent(projectId)}/conversations/search?${new URLSearchParams({ q })}`,
    ),
  updateConversation: (id: string, body: UpdateConversationBody) =>
    request(Conversation, `/conversations/${id}`, json('PATCH', body)),
  deleteConversation: (id: string) =>
    request(z.null(), `/conversations/${id}`, { method: 'DELETE' }),
  conversationEvents: (id: string) => request(z.array(ChatEvent), `/conversations/${id}/events`),
  sendChatMessage: (id: string, body: SendChatMessageBody) =>
    request(Conversation, `/conversations/${id}/messages`, json('POST', body)),
  cancelChat: (id: string) =>
    request(Conversation, `/conversations/${id}/cancel`, { method: 'POST' }),
  answerChatQuestion: (id: string, eventId: number, body: AnswerChatQuestionBody) =>
    request(ChatEvent, `/conversations/${id}/events/${eventId}/answer`, json('POST', body)),
  undoChatAction: (id: string, eventId: number) =>
    request(ChatEvent, `/conversations/${id}/events/${eventId}/undo`, { method: 'POST' }),

  // Questions
  pendingQuestions: () => request(z.array(AgentQuestion), '/questions'),
  answerQuestion: (id: string, body: AnswerQuestionBody) =>
    request(AgentQuestion, `/questions/${id}/answer`, json('POST', body)),

  // Settings
  getSettings: () => request(PublicSettings, '/settings'),
  updateSettings: (body: UpdateSettingsBody) =>
    request(PublicSettings, '/settings', json('PATCH', body)),
  forgeTokens: (force = false) =>
    request(z.array(ForgeTokenStatus), `/settings/forges${force ? '?force=true' : ''}`),

  // Web Push notifications: the devices of the user
  pushKey: () => request(PushKey, '/push/key'),
  pushDevices: () => request(z.array(PushDevice), '/push/devices'),
  addPushDevice: (body: PushSubscriptionBody) =>
    request(PushDevice, '/push/devices', json('POST', body)),
  removePushDevice: (id: string) =>
    request(z.null(), `/push/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  testPush: () => request(PushTestResult, '/push/test', { method: 'POST' }),

  // Webhooks (Gotify, ntfy, Slack… or custom) that receive the user's notifications
  webhooks: () => request(z.array(NotificationWebhook), '/notification-webhooks'),
  addWebhook: (body: NotificationWebhookBody) =>
    request(NotificationWebhook, '/notification-webhooks', json('POST', body)),
  updateWebhook: (id: string, body: NotificationWebhookBody) =>
    request(NotificationWebhook, `/notification-webhooks/${id}`, json('PUT', body)),
  removeWebhook: (id: string) =>
    request(z.null(), `/notification-webhooks/${id}`, { method: 'DELETE' }),
  testWebhook: (id: string) =>
    request(z.null(), `/notification-webhooks/${id}/test`, { method: 'POST' }),

  // Forge CLIs (gh, glab)
  listForgeClis: () => request(z.array(ForgeCli), '/forge-clis'),
  installForgeCli: (forge: ForgeKind) =>
    request(ForgeCli, `/forge-clis/${forge}/install`, { method: 'POST' }),
  uninstallForgeCli: (forge: ForgeKind) =>
    request(ForgeCli, `/forge-clis/${forge}`, { method: 'DELETE' }),
  loginForgeCli: (forge: ForgeKind) =>
    request(LoginSession, `/forge-clis/${forge}/login`, { method: 'POST' }),

  // Dev tools (mise, Android SDK, Chromium)
  listDevTools: () => request(z.array(DevTool), '/dev-tools'),
  installDevTool: (id: DevToolId) =>
    request(DevTool, `/dev-tools/${id}/install`, { method: 'POST' }),
  uninstallDevTool: (id: DevToolId) => request(DevTool, `/dev-tools/${id}`, { method: 'DELETE' }),
  pruneMiseVersions: () => request(DevTool, '/dev-tools/mise/prune', { method: 'POST' }),

  // Coding harnesses
  listHarnesses: () => request(z.array(Harness), '/harnesses'),
  harnessModels: () => request(AgentModels, '/harnesses/models'),
  installHarness: (id: HarnessId) =>
    request(Harness, `/harnesses/${id}/install`, { method: 'POST' }),
  uninstallHarness: (id: HarnessId) => request(Harness, `/harnesses/${id}`, { method: 'DELETE' }),
  checkHarness: (id: HarnessId, force = false) =>
    request(HarnessCheck, `/harnesses/${id}/check${force ? '?force=true' : ''}`),
  loginHarness: (id: HarnessId) =>
    request(LoginSession, `/harnesses/${id}/login`, { method: 'POST' }),

  // Skills library
  listSkills: () => request(z.array(Skill), '/skills'),
  getSkill: (name: string) => request(SkillDetail, `/skills/${encodeURIComponent(name)}`),
  createSkill: (content: string) => request(Skill, '/skills', json('POST', { content })),
  editSkill: (name: string, content: string) =>
    request(Skill, `/skills/${encodeURIComponent(name)}`, json('PUT', { content })),
  deleteSkill: (name: string) =>
    request(z.null(), `/skills/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  updateSkill: (name: string) =>
    request(Skill, `/skills/${encodeURIComponent(name)}/update`, { method: 'POST' }),
  scanGitSkills: (body: GitSkillsBody) =>
    request(GitSkillScan, '/skills/git/scan', json('POST', body)),
  importGitSkills: (body: ImportGitSkillsBody) =>
    request(z.array(Skill), '/skills/git', json('POST', body)),
  importZipSkills: (file: File) => {
    const body = new FormData()
    body.append('file', file, file.name)
    return request(z.array(Skill), '/skills/zip', { method: 'POST', body })
  },
}
