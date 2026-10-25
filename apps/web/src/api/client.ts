import {
  AgentModels,
  AgentQuestion,
  AgentRun,
  ApiError,
  DevApk,
  DevTool,
  ForgeCli,
  ForgeRepositories,
  ForgeTokenStatus,
  Harness,
  HarnessCheck,
  ProjectSummary,
  Project,
  PublicSettings,
  Review,
  RunEvent,
  Ticket,
  TicketDiff,
  TicketForgeStatus,
  type AnswerQuestionBody,
  type AgentRunStatus,
  type CreateProjectBody,
  type CreateRepositoryBody,
  type CreateTicketBody,
  type DevToolId,
  type ForgeKind,
  type HarnessId,
  type ReworkBody,
  type StartRunBody,
  type UpdateProjectBody,
  type UpdateSettingsBody,
  type UpdateTicketBody,
} from '@kanbrigade/shared'
import { z, type ZodType } from 'zod'

export class RequestError extends Error {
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
    headers: init?.body ? { 'content-type': 'application/json' } : undefined,
  })
  if (!response.ok) {
    const body = ApiError.safeParse(await response.json().catch(() => undefined))
    throw new RequestError(response.status, body.success ? body.data.error : response.statusText)
  }
  return schema.parse(response.status === 204 ? null : await response.json())
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
})

const ticketPath = (projectId: string, id?: number) =>
  `/projects/${encodeURIComponent(projectId)}/tickets${id === undefined ? '' : `/${id}`}`

export const api = {
  // Projets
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
  reworkTicket: (projectId: string, id: number, body: ReworkBody) =>
    request(AgentRun, `${ticketPath(projectId, id)}/rework`, json('POST', body)),

  // Forges : PR, CI et APK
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

  // Exécutions
  listRuns: (filter: { projectId?: string; status?: AgentRunStatus[] } = {}) => {
    const params = new URLSearchParams()
    if (filter.projectId) params.set('projectId', filter.projectId)
    if (filter.status) params.set('status', filter.status.join(','))
    return request(z.array(AgentRun), `/runs?${params}`)
  },
  getRun: (id: string) => request(AgentRun, `/runs/${id}`),
  runEvents: (id: string) => request(z.array(RunEvent), `/runs/${id}/events`),
  runQuestions: (id: string) => request(z.array(AgentQuestion), `/runs/${id}/questions`),
  cancelRun: (id: string) => request(AgentRun, `/runs/${id}/cancel`, { method: 'POST' }),
  runLog: (id: string) => request(z.object({ text: z.string() }), `/runs/${id}/log`),
  sendInput: (id: string, text: string) =>
    request(z.null(), `/runs/${id}/input`, json('POST', { text })),

  // Questions
  pendingQuestions: () => request(z.array(AgentQuestion), '/questions'),
  answerQuestion: (id: string, body: AnswerQuestionBody) =>
    request(AgentQuestion, `/questions/${id}/answer`, json('POST', body)),

  // Réglages
  getSettings: () => request(PublicSettings, '/settings'),
  updateSettings: (body: UpdateSettingsBody) =>
    request(PublicSettings, '/settings', json('PATCH', body)),
  forgeTokens: (force = false) =>
    request(z.array(ForgeTokenStatus), `/settings/forges${force ? '?force=true' : ''}`),

  // CLI des forges (gh, glab)
  listForgeClis: () => request(z.array(ForgeCli), '/forge-clis'),
  installForgeCli: (forge: ForgeKind) =>
    request(ForgeCli, `/forge-clis/${forge}/install`, { method: 'POST' }),
  uninstallForgeCli: (forge: ForgeKind) =>
    request(ForgeCli, `/forge-clis/${forge}`, { method: 'DELETE' }),
  loginForgeCli: (forge: ForgeKind) =>
    request(z.object({ session: z.string() }), `/forge-clis/${forge}/login`, { method: 'POST' }),

  // Outils de développement (mise)
  listDevTools: () => request(z.array(DevTool), '/dev-tools'),
  installDevTool: (id: DevToolId) =>
    request(DevTool, `/dev-tools/${id}/install`, { method: 'POST' }),
  uninstallDevTool: (id: DevToolId) => request(DevTool, `/dev-tools/${id}`, { method: 'DELETE' }),

  // Harnais de code
  listHarnesses: () => request(z.array(Harness), '/harnesses'),
  harnessModels: () => request(AgentModels, '/harnesses/models'),
  installHarness: (id: HarnessId) =>
    request(Harness, `/harnesses/${id}/install`, { method: 'POST' }),
  uninstallHarness: (id: HarnessId) => request(Harness, `/harnesses/${id}`, { method: 'DELETE' }),
  checkHarness: (id: HarnessId, force = false) =>
    request(HarnessCheck, `/harnesses/${id}/check${force ? '?force=true' : ''}`),
  loginHarness: (id: HarnessId) =>
    request(z.object({ session: z.string() }), `/harnesses/${id}/login`, { method: 'POST' }),
}
