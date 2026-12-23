import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import {
  AgentRole,
  AutomationAction,
  AutomationInput,
  AutomationLimits,
  AutomationNotify,
  AutomationTicket,
  AutomationTrigger,
  ColumnId,
  DefaultAgents,
  Effort,
  HarnessId,
  McpKeyValue,
  McpRole,
  McpTransport,
  PlatformTool,
  RepoAccess,
  Workflow,
  WorkflowTemplateId,
} from '@kanbrigade/shared'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import type { ChatService } from '../chat/chat-service.js'
import { VERSION } from '../lib/version.js'
import { errorBody } from '../lib/http-error.js'

/**
 * Platform MCP server of the chat agent, at `/mcp/chat/<token>`: one URL per conversation,
 * which identifies its project. The agent reads the tickets of every project, and creates or
 * edits tickets in the columns where no agent starts. It also changes the settings of the
 * project's owner (MCP catalog, skills, agent profiles, projects' activations, workflows and
 * automations).
 * Without `project`, the tools aim at the conversation's project.
 */
export const chatMcpRoutes: FastifyPluginAsync<{ chat: ChatService }> = async (app, { chat }) => {
  app.all<{ Params: { token: string } }>('/mcp/chat/:token', async (request, reply) => {
    const conversation = chat.findByMcpToken(request.params.token)
    if (!conversation) return reply.code(401).send(errorBody('mcpTokenUnknown'))

    const server = buildServer(chat, conversation.id)
    // Stateless mode: one server and one transport per request.
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
    reply.hijack()
    reply.raw.on('close', () => {
      void transport.close()
      void server.close()
    })
    await server.connect(transport)
    await transport.handleRequest(request.raw, reply.raw, request.body)
  })
}

const text = (value: string) => ({ content: [{ type: 'text' as const, text: value }] })

const TicketNumber = z.number().int().positive().describe('Ticket number')
const Project = z
  .string()
  .min(1)
  .optional()
  .describe('Id of another project (list_projects); absent: the conversation’s project')
const ChatStatus = ColumnId.describe(
  'Id of a column open to the chat agent, as list_tickets gives it',
)

function buildServer(chat: ChatService, id: string): McpServer {
  const server = new McpServer({ name: 'kanbrigade', version: VERSION })

  server.registerTool(
    'list_projects',
    {
      description:
        'Lists the Kanbrigade projects: name, id (project parameter of the other tools), ' +
        'branch, number of tickets, and where to read their code.',
      inputSchema: {},
    },
    async () => text(await chat.mcpListProjects(id)),
  )

  server.registerTool(
    'project_code',
    {
      description:
        'Updates the copy of the code of another project (main branch of the remote repository) ' +
        'and returns its path, to read without changing anything. It stays up to date for the ' +
        'whole conversation.',
      inputSchema: { project: z.string().min(1).describe('Id of the project (list_projects)') },
    },
    async ({ project }) => text(await chat.mcpProjectCode(id, project)),
  )

  server.registerTool(
    'list_tickets',
    {
      description:
        'Lists the columns of a project (title and id) and their tickets: number and title.',
      inputSchema: { status: ColumnId.optional().describe('A single column'), project: Project },
    },
    async ({ status, project }) => text(await chat.mcpListTickets(id, status, project)),
  )

  server.registerTool(
    'get_ticket',
    {
      description: 'Reads a ticket: metadata, markdown body and list of attachments.',
      inputSchema: { id: TicketNumber, project: Project },
    },
    async ({ id: ticketId, project }) => text(await chat.mcpGetTicket(id, ticketId, project)),
  )

  server.registerTool(
    'get_attachment',
    {
      description:
        'Returns the content of an attachment of a ticket: an image, or the text of a file.',
      inputSchema: {
        id: TicketNumber,
        name: z.string().min(1).describe('Name of the attachment, as get_ticket lists it'),
        project: Project,
      },
    },
    async ({ id: ticketId, name, project }) => {
      const file = await chat.mcpGetAttachment(id, ticketId, name, project)
      return file.kind === 'image'
        ? { content: [{ type: 'image' as const, data: file.data, mimeType: file.mimeType }] }
        : text(file.text)
    },
  )

  server.registerTool(
    'create_ticket',
    {
      description:
        'Creates a ticket, by default in the entry column of the board. The user can undo the ' +
        'creation.',
      inputSchema: {
        title: z.string().trim().min(1).describe('Short title, in the imperative'),
        body: z.string().default('').describe('Markdown body of the ticket'),
        status: ChatStatus.optional(),
        project: Project,
      },
    },
    async (input) => text(await chat.mcpCreateTicket(id, input)),
  )

  server.registerTool(
    'update_ticket',
    {
      description:
        'Rewrites the title and/or the markdown body (full text) of a ticket, or moves it ' +
        'between the columns open to the chat agent. The user can undo the change.',
      inputSchema: {
        id: TicketNumber,
        title: z.string().trim().min(1).optional(),
        body: z.string().optional().describe('New full markdown body of the ticket'),
        status: ChatStatus.optional(),
        project: Project,
      },
    },
    async (input) => text(await chat.mcpUpdateTicket(id, input)),
  )

  registerSettingsTools(server, chat, id)
  return server
}

const UNDO = 'The user can undo the change.'

const McpServerFields = {
  name: z
    .string()
    .min(1)
    .describe('Name of the server (letters, digits, - _), prefix of its tools'),
  description: z.string().optional(),
  transport: McpTransport.optional().describe('http (default), sse, or stdio for a command'),
  url: z.string().optional().describe('URL of the server (http and sse)'),
  headers: z
    .array(McpKeyValue)
    .optional()
    .describe('HTTP headers; a masked value sent back as is keeps the stored value'),
  command: z.string().optional().describe('Command to run (stdio)'),
  args: z.array(z.string()).optional(),
  env: z
    .array(McpKeyValue)
    .optional()
    .describe('Environment variables (stdio), secret like the headers'),
  trustedReadOnly: z
    .boolean()
    .optional()
    .describe('Its tools are allowed to the read-only roles (spec, review, chat)'),
}

const AgentProfileFields = {
  id: AgentRole.describe('Id of the profile (lowercase, digits, -), named by the columns'),
  name: z.string().optional().describe('Displayed name'),
  access: RepoAccess.optional().describe(
    'Rights on the repository: read, execute (runs commands), write (changes and pushes)',
  ),
  tools: z
    .array(PlatformTool)
    .optional()
    .describe('Kanbrigade tools of the profile, besides get_ticket and get_attachment'),
  git: z.boolean().optional().describe('Commits and pushes the ticket’s branch (needs write)'),
  harness: HarnessId.optional().describe('Default harness of the profile'),
  model: z.string().optional().describe('Model; empty: the harness’s'),
  effort: Effort.optional().describe(
    'Reasoning effort (none, minimal, low, medium, high, xhigh, max; which ones depend on the ' +
      'harness and the model); empty: the application’s for the harness',
  ),
  prompt: z.string().optional().describe('Instructions of the role in the system prompt'),
}

const ActivationFields = {
  role: McpRole.describe('Role: "chat" (the chat agent) or the id of an agent profile'),
  enabled: z.boolean().describe('true: given to the role; false: removed'),
  project: Project,
}

/** An automation as the agent writes it: it never switches one on (`ChatSettings`). */
const AutomationFields = {
  name: AutomationInput.shape.name.describe('Name of the automation'),
  trigger: AutomationTrigger.describe(
    'What starts it, all its fields at once: one left out takes its default. The pull request ' +
      'filters (authors, labels, branches, files…) apply when they are not empty; “@default” in ' +
      'branches is the main branch. Without authors, an issue opened, a pull request or its CI ' +
      'may come from anyone: the agent then only reads. feed: the new articles of an RSS or Atom ' +
      'feed (url), whose title or text has one of the keywords when there are any; its agent ' +
      'only reads too. Only the user can lift this, by ticking the trust in the events from ' +
      'outside (trustExternal) in the form. weekday: 1 is Monday',
  ),
  action: AutomationAction.describe(
    'What it does, all its fields at once: agent (output: report, newPr, push to the pull ' +
      'request, or context: chosen from where the comment is), review (reviews the pull request) ' +
      'or merge (after a passed CI or on a comment). profile: id of list_agent_profiles. The ' +
      'instructions can use {{title}}, {{description}}, {{author}}, {{url}}, {{comment}}, ' +
      '{{failedChecks}} and {{date}}, when the trigger gives them',
  ),
  ticket: AutomationTicket.describe(
    'Ticket of each execution: none (default), create (right away, the agent of its column does ' +
      'the work), or agent (the agent creates up to max tickets if useful, with a report or a ' +
      'review). column: id of get_workflow',
  ),
  limits: AutomationLimits.describe(
    'perDay: executions per day; attempts: executions in a row on a pull request without a new ' +
      'commit from outside Kanbrigade',
  ),
  notify: AutomationNotify.describe(
    'Notifications to the user. mode: settings (default: as their settings say), custom (only ' +
      'the moments of on: approval of a merge, question of the agent, done, failed, daily limit ' +
      'reached) or none',
  ),
}

/** Workflow without its checks: they run in the service, whose message the agent reads. */
const WorkflowInput = z.object(Workflow.shape)

/**
 * Tools of the settings of the project's owner: MCP catalog, skills, agent profiles, and the
 * activations, workflow and automations of their projects. Every change can be undone by the user.
 */
function registerSettingsTools(server: McpServer, chat: ChatService, id: string) {
  const tools = chat.settingsTools
  const scope = () => chat.settingsScope(id)

  server.registerTool(
    'list_mcp_servers',
    {
      description:
        'Lists the catalog of external MCP servers (secret values masked) and the roles that ' +
        'get each one in a project.',
      inputSchema: { project: Project },
    },
    ({ project }) => text(tools.listMcpServers(scope(), project)),
  )

  server.registerTool(
    'create_mcp_server',
    {
      description: `Adds an MCP server to the catalog. ${UNDO}`,
      inputSchema: McpServerFields,
    },
    (input) => text(tools.createMcpServer(scope(), input)),
  )

  server.registerTool(
    'update_mcp_server',
    {
      description: `Changes an MCP server of the catalog: only the given fields change. ${UNDO}`,
      inputSchema: McpServerFields,
    },
    (input) => text(tools.updateMcpServer(scope(), input)),
  )

  server.registerTool(
    'delete_mcp_server',
    {
      description: `Deletes an MCP server from the catalog and the projects. ${UNDO}`,
      inputSchema: { name: z.string().min(1) },
    },
    ({ name }) => text(tools.deleteMcpServer(scope(), name)),
  )

  server.registerTool(
    'list_skills',
    {
      description:
        'Lists the skill library (name, description, origin) and the roles that get each one ' +
        'in a project.',
      inputSchema: { project: Project },
    },
    async ({ project }) => text(await tools.listSkills(scope(), project)),
  )

  server.registerTool(
    'get_skill',
    {
      description: 'Reads a skill: its full SKILL.md and the list of its files.',
      inputSchema: { name: z.string().min(1) },
    },
    async ({ name }) => text(await tools.getSkill(scope(), name)),
  )

  const SkillContent = z
    .string()
    .min(1)
    .describe('Full content of the SKILL.md, with a name and description frontmatter')

  server.registerTool(
    'create_skill',
    {
      description: `Creates a skill in the library from its SKILL.md. ${UNDO}`,
      inputSchema: { content: SkillContent },
    },
    async ({ content }) => text(await tools.createSkill(scope(), content)),
  )

  server.registerTool(
    'edit_skill',
    {
      description: `Rewrites the SKILL.md of a skill (its name does not change). ${UNDO}`,
      inputSchema: { name: z.string().min(1), content: SkillContent },
    },
    async ({ name, content }) => text(await tools.editSkill(scope(), name, content)),
  )

  server.registerTool(
    'delete_skill',
    {
      description: `Deletes a skill from the library and the projects. ${UNDO}`,
      inputSchema: { name: z.string().min(1) },
    },
    async ({ name }) => text(await tools.deleteSkill(scope(), name)),
  )

  server.registerTool(
    'import_git_skills',
    {
      description:
        'Without paths: lists the skills (folders with a SKILL.md) of a git repository. With ' +
        `paths: imports those into the library. ${UNDO}`,
      inputSchema: {
        url: z.string().trim().min(1).describe('URL of the git repository'),
        ref: z.string().optional().describe('Branch, tag or commit; absent: the default branch'),
        path: z.string().optional().describe('Folder to search; absent: the whole repository'),
        paths: z
          .array(z.string())
          .optional()
          .describe('Folders of the skills to import, as the list gives them'),
      },
    },
    async (input) => text(await tools.importGitSkills(scope(), input)),
  )

  server.registerTool(
    'list_agent_profiles',
    {
      description:
        'Lists the agent profile library (rights, tools, harness, model, effort, prompt) and the ' +
        'projects where a column launches each one.',
      inputSchema: {},
    },
    () => text(tools.listAgentProfiles(scope())),
  )

  server.registerTool(
    'create_agent_profile',
    {
      description: `Creates an agent profile (name and access required). ${UNDO}`,
      inputSchema: AgentProfileFields,
    },
    (input) => text(tools.createAgentProfile(scope(), input)),
  )

  server.registerTool(
    'update_agent_profile',
    {
      description: `Changes an agent profile: only the given fields change. ${UNDO}`,
      inputSchema: AgentProfileFields,
    },
    (input) => text(tools.updateAgentProfile(scope(), input)),
  )

  server.registerTool(
    'delete_agent_profile',
    {
      description:
        'Deletes an agent profile; refused for a built-in profile ' +
        `(spec, dev, review, docs, security-audit, pr-review, analyst) or one a column still launches. ${UNDO}`,
      inputSchema: { id: z.string().min(1) },
    },
    ({ id: profile }) => text(tools.deleteAgentProfile(scope(), profile)),
  )

  server.registerTool(
    'set_project_mcp_servers',
    {
      description: `Gives or removes a catalog MCP server to or from a role of a project. ${UNDO}`,
      inputSchema: {
        name: z.string().min(1).describe('Name of the MCP server'),
        ...ActivationFields,
      },
    },
    async (input) => text(await tools.setProjectMcpServer(scope(), input)),
  )

  server.registerTool(
    'set_project_skills',
    {
      description: `Gives or removes a library skill to or from a role of a project. ${UNDO}`,
      inputSchema: { name: z.string().min(1).describe('Name of the skill'), ...ActivationFields },
    },
    async (input) => text(await tools.setProjectSkill(scope(), input)),
  )

  server.registerTool(
    'get_workflow',
    {
      description:
        'Reads the workflow of a project: columns in order (id, title, agent profile, ' +
        'autoStart, onSuccess, onBlocking, chat, number of tickets), entry and end columns, ' +
        'and the harness of each profile.',
      inputSchema: { project: Project },
    },
    async ({ project }) => text(await tools.getWorkflow(scope(), project)),
  )

  server.registerTool(
    'list_workflow_templates',
    {
      description: 'Lists the workflow templates (standard, fast, audit, docs, manual).',
      inputSchema: {},
    },
    () => text(tools.listWorkflowTemplates()),
  )

  server.registerTool(
    'set_workflow',
    {
      description:
        'Replaces the full workflow of a project, or applies a template. The tickets of the ' +
        'removed columns go where columnMoves says, without starting any agent: without a ' +
        `destination, the change is refused. ${UNDO}`,
      inputSchema: {
        workflow: WorkflowInput.optional().describe(
          'Full workflow: columns in order, entry (where tickets arrive), done (end)',
        ),
        template: z.enum(WorkflowTemplateId).optional().describe('Template to apply'),
        columnMoves: z
          .record(ColumnId, ColumnId)
          .optional()
          .describe('Removed column → column where its tickets go'),
        defaultAgents: DefaultAgents.optional().describe('Harness of each profile (id → harness)'),
        project: Project,
      },
    },
    async (input) => text(await tools.setWorkflow(scope(), input)),
  )

  server.registerTool(
    'list_automations',
    {
      description:
        'Lists the automations of a project: trigger, action, ticket, limits, ' +
        'notifications, whether each one is on, why it cannot run, next date and last execution.',
      inputSchema: { project: Project },
    },
    ({ project }) => text(tools.listAutomations(scope(), project)),
  )

  const SWITCHED_OFF = 'It is saved switched off: only the user switches it on.'

  server.registerTool(
    'create_automation',
    {
      description:
        'Creates an automation of a project: when something happens, launch an agent, review or ' +
        `merge a pull request. ${SWITCHED_OFF} ${UNDO}`,
      inputSchema: {
        ...AutomationFields,
        ticket: AutomationFields.ticket.optional(),
        limits: AutomationFields.limits.optional(),
        notify: AutomationFields.notify.optional(),
        project: Project,
      },
    },
    async (input) => text(await tools.createAutomation(scope(), input)),
  )

  const AutomationId = z.string().min(1).describe('Id of the automation (list_automations)')

  server.registerTool(
    'update_automation',
    {
      description:
        'Changes an automation: only the given fields change, each replaced as a whole (start ' +
        `from what list_automations gives). ${SWITCHED_OFF} ${UNDO}`,
      inputSchema: {
        id: AutomationId,
        name: AutomationFields.name.optional(),
        trigger: AutomationFields.trigger.optional(),
        action: AutomationFields.action.optional(),
        ticket: AutomationFields.ticket.optional(),
        limits: AutomationFields.limits.optional(),
        notify: AutomationFields.notify.optional(),
        enabled: z.literal(false).optional().describe('false: switches it off, nothing else'),
        project: Project,
      },
    },
    async (input) => text(await tools.updateAutomation(scope(), input)),
  )

  server.registerTool(
    'delete_automation',
    {
      description: `Deletes an automation; its executions in progress finish. ${UNDO}`,
      inputSchema: { id: AutomationId, project: Project },
    },
    async ({ id: automation, project }) =>
      text(await tools.deleteAutomation(scope(), automation, project)),
  )
}
