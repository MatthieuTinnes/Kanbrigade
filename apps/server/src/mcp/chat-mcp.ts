import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import {
  AgentRole,
  ColumnId,
  DefaultAgents,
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

/**
 * Platform MCP server of the chat agent, at `/mcp/chat/<token>`: one URL per conversation,
 * which identifies its project. The agent reads the tickets of every project, and creates or
 * edits tickets in the columns where no agent starts. It also changes the settings of the
 * project's owner (MCP catalog, skills, agent profiles, projects' activations and workflows).
 * Without `project`, the tools aim at the conversation's project.
 */
export const chatMcpRoutes: FastifyPluginAsync<{ chat: ChatService }> = async (app, { chat }) => {
  app.all<{ Params: { token: string } }>('/mcp/chat/:token', async (request, reply) => {
    const conversation = chat.findByMcpToken(request.params.token)
    if (!conversation) return reply.code(401).send({ error: 'Jeton MCP inconnu' })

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

const TicketNumber = z.number().int().positive().describe('Numéro du ticket')
const Project = z
  .string()
  .min(1)
  .optional()
  .describe('Identifiant d’un autre projet (list_projects) ; absent : le projet de la discussion')
const ChatStatus = ColumnId.describe(
  'Identifiant d’une colonne ouverte à l’agent de discussion, tel que list_tickets le donne',
)

function buildServer(chat: ChatService, id: string): McpServer {
  const server = new McpServer({ name: 'kanbrigade', version: VERSION })

  server.registerTool(
    'list_projects',
    {
      description:
        'Liste les projets de Kanbrigade : nom, identifiant (paramètre project des autres outils), ' +
        'branche, nombre de tickets, et où lire leur code.',
      inputSchema: {},
    },
    async () => text(await chat.mcpListProjects(id)),
  )

  server.registerTool(
    'project_code',
    {
      description:
        'Met à jour la copie du code d’un autre projet (branche principale du dépôt distant) et ' +
        'renvoie son chemin, à lire sans rien modifier. Elle reste à jour pour toute la discussion.',
      inputSchema: { project: z.string().min(1).describe('Identifiant du projet (list_projects)') },
    },
    async ({ project }) => text(await chat.mcpProjectCode(id, project)),
  )

  server.registerTool(
    'list_tickets',
    {
      description:
        'Liste les colonnes d’un projet (titre et identifiant) et leurs tickets : numéro et titre.',
      inputSchema: { status: ColumnId.optional().describe('Une seule colonne'), project: Project },
    },
    async ({ status, project }) => text(await chat.mcpListTickets(id, status, project)),
  )

  server.registerTool(
    'get_ticket',
    {
      description: 'Lit un ticket : métadonnées, corps markdown et liste des pièces jointes.',
      inputSchema: { id: TicketNumber, project: Project },
    },
    async ({ id: ticketId, project }) => text(await chat.mcpGetTicket(id, ticketId, project)),
  )

  server.registerTool(
    'get_attachment',
    {
      description:
        'Renvoie le contenu d’une pièce jointe d’un ticket : une image, ou le texte d’un fichier.',
      inputSchema: {
        id: TicketNumber,
        name: z.string().min(1).describe('Nom de la pièce jointe, tel que listé par get_ticket'),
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
        'Crée un ticket, par défaut dans la colonne d’entrée du tableau. L’utilisateur peut ' +
        'annuler la création.',
      inputSchema: {
        title: z.string().trim().min(1).describe('Titre court, à l’impératif'),
        body: z.string().default('').describe('Corps markdown du ticket'),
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
        'Réécrit le titre et/ou le corps markdown (texte complet) d’un ticket, ou le déplace ' +
        'entre les colonnes ouvertes à l’agent de discussion. L’utilisateur peut annuler la ' +
        'modification.',
      inputSchema: {
        id: TicketNumber,
        title: z.string().trim().min(1).optional(),
        body: z.string().optional().describe('Nouveau corps markdown complet du ticket'),
        status: ChatStatus.optional(),
        project: Project,
      },
    },
    async (input) => text(await chat.mcpUpdateTicket(id, input)),
  )

  registerSettingsTools(server, chat, id)
  return server
}

const UNDO = 'L’utilisateur peut annuler la modification.'

const McpServerFields = {
  name: z
    .string()
    .min(1)
    .describe('Nom du serveur (lettres, chiffres, - _), préfixe de ses outils'),
  description: z.string().optional(),
  transport: McpTransport.optional().describe('http (défaut), sse, ou stdio pour une commande'),
  url: z.string().optional().describe('URL du serveur (http et sse)'),
  headers: z
    .array(McpKeyValue)
    .optional()
    .describe(
      'En-têtes HTTP ; une valeur masquée renvoyée telle quelle garde la valeur enregistrée',
    ),
  command: z.string().optional().describe('Commande à lancer (stdio)'),
  args: z.array(z.string()).optional(),
  env: z
    .array(McpKeyValue)
    .optional()
    .describe('Variables d’environnement (stdio), secrètes comme les en-têtes'),
  trustedReadOnly: z
    .boolean()
    .optional()
    .describe('Ses outils sont permis aux rôles en lecture seule (spec, review, chat)'),
}

const AgentProfileFields = {
  id: AgentRole.describe('Identifiant du profil (minuscules, chiffres, -), nommé par les colonnes'),
  name: z.string().optional().describe('Nom affiché'),
  access: RepoAccess.optional().describe(
    'Droits sur le dépôt : read (lecture), execute (lance des commandes), write (modifie et pousse)',
  ),
  tools: z
    .array(PlatformTool)
    .optional()
    .describe('Outils Kanbrigade du profil, en plus de get_ticket et get_attachment'),
  git: z.boolean().optional().describe('Commite et pousse la branche du ticket (demande write)'),
  harness: HarnessId.optional().describe('Harnais par défaut du profil'),
  model: z.string().optional().describe('Modèle ; vide : celui du harnais'),
  prompt: z.string().optional().describe('Instructions du rôle dans le prompt système'),
}

const ActivationFields = {
  role: McpRole.describe('Rôle : "chat" (l’agent de discussion) ou l’id d’un profil d’agent'),
  enabled: z.boolean().describe('true : donné au rôle ; false : retiré'),
  project: Project,
}

/** Workflow without its checks: they run in the service, whose message the agent reads. */
const WorkflowInput = z.object(Workflow.shape)

/**
 * Tools of the settings of the project's owner: MCP catalog, skills, agent profiles, and the
 * activations and workflow of their projects. Every change can be undone by the user.
 */
function registerSettingsTools(server: McpServer, chat: ChatService, id: string) {
  const tools = chat.settingsTools
  const scope = () => chat.settingsScope(id)

  server.registerTool(
    'list_mcp_servers',
    {
      description:
        'Liste le catalogue des serveurs MCP externes (valeurs secrètes masquées) et les rôles ' +
        'qui reçoivent chacun dans un projet.',
      inputSchema: { project: Project },
    },
    ({ project }) => text(tools.listMcpServers(scope(), project)),
  )

  server.registerTool(
    'create_mcp_server',
    {
      description: `Ajoute un serveur MCP au catalogue. ${UNDO}`,
      inputSchema: McpServerFields,
    },
    (input) => text(tools.createMcpServer(scope(), input)),
  )

  server.registerTool(
    'update_mcp_server',
    {
      description: `Modifie un serveur MCP du catalogue : seuls les champs donnés changent. ${UNDO}`,
      inputSchema: McpServerFields,
    },
    (input) => text(tools.updateMcpServer(scope(), input)),
  )

  server.registerTool(
    'delete_mcp_server',
    {
      description: `Supprime un serveur MCP du catalogue et des projets. ${UNDO}`,
      inputSchema: { name: z.string().min(1) },
    },
    ({ name }) => text(tools.deleteMcpServer(scope(), name)),
  )

  server.registerTool(
    'list_skills',
    {
      description:
        'Liste la bibliothèque de skills (nom, description, origine) et les rôles qui reçoivent ' +
        'chacun dans un projet.',
      inputSchema: { project: Project },
    },
    async ({ project }) => text(await tools.listSkills(scope(), project)),
  )

  server.registerTool(
    'get_skill',
    {
      description: 'Lit un skill : son SKILL.md complet et la liste de ses fichiers.',
      inputSchema: { name: z.string().min(1) },
    },
    async ({ name }) => text(await tools.getSkill(scope(), name)),
  )

  const SkillContent = z
    .string()
    .min(1)
    .describe('Contenu complet du SKILL.md, avec un frontmatter name et description')

  server.registerTool(
    'create_skill',
    {
      description: `Crée un skill dans la bibliothèque à partir de son SKILL.md. ${UNDO}`,
      inputSchema: { content: SkillContent },
    },
    async ({ content }) => text(await tools.createSkill(scope(), content)),
  )

  server.registerTool(
    'edit_skill',
    {
      description: `Réécrit le SKILL.md d’un skill (son name ne change pas). ${UNDO}`,
      inputSchema: { name: z.string().min(1), content: SkillContent },
    },
    async ({ name, content }) => text(await tools.editSkill(scope(), name, content)),
  )

  server.registerTool(
    'delete_skill',
    {
      description: `Supprime un skill de la bibliothèque et des projets. ${UNDO}`,
      inputSchema: { name: z.string().min(1) },
    },
    async ({ name }) => text(await tools.deleteSkill(scope(), name)),
  )

  server.registerTool(
    'import_git_skills',
    {
      description:
        'Sans paths : liste les skills (dossiers avec un SKILL.md) d’un dépôt git. Avec paths : ' +
        `importe ceux-là dans la bibliothèque. ${UNDO}`,
      inputSchema: {
        url: z.string().trim().min(1).describe('URL du dépôt git'),
        ref: z
          .string()
          .optional()
          .describe('Branche, tag ou commit ; absent : la branche par défaut'),
        path: z.string().optional().describe('Dossier où chercher ; absent : tout le dépôt'),
        paths: z
          .array(z.string())
          .optional()
          .describe('Dossiers des skills à importer, tels que la liste les donne'),
      },
    },
    async (input) => text(await tools.importGitSkills(scope(), input)),
  )

  server.registerTool(
    'list_agent_profiles',
    {
      description:
        'Liste la bibliothèque des profils d’agents (droits, outils, harnais, modèle, prompt) et ' +
        'les projets dont une colonne lance chacun.',
      inputSchema: {},
    },
    () => text(tools.listAgentProfiles(scope())),
  )

  server.registerTool(
    'create_agent_profile',
    {
      description: `Crée un profil d’agent (name et access requis). ${UNDO}`,
      inputSchema: AgentProfileFields,
    },
    (input) => text(tools.createAgentProfile(scope(), input)),
  )

  server.registerTool(
    'update_agent_profile',
    {
      description: `Modifie un profil d’agent : seuls les champs donnés changent. ${UNDO}`,
      inputSchema: AgentProfileFields,
    },
    (input) => text(tools.updateAgentProfile(scope(), input)),
  )

  server.registerTool(
    'delete_agent_profile',
    {
      description:
        'Supprime un profil d’agent ; refusé pour un profil intégré (spec, dev, review) ou ' +
        `qu’une colonne lance encore. ${UNDO}`,
      inputSchema: { id: z.string().min(1) },
    },
    ({ id: profile }) => text(tools.deleteAgentProfile(scope(), profile)),
  )

  server.registerTool(
    'set_project_mcp_servers',
    {
      description: `Donne ou retire un serveur MCP du catalogue à un rôle d’un projet. ${UNDO}`,
      inputSchema: { name: z.string().min(1).describe('Nom du serveur MCP'), ...ActivationFields },
    },
    async (input) => text(await tools.setProjectMcpServer(scope(), input)),
  )

  server.registerTool(
    'set_project_skills',
    {
      description: `Donne ou retire un skill de la bibliothèque à un rôle d’un projet. ${UNDO}`,
      inputSchema: { name: z.string().min(1).describe('Nom du skill'), ...ActivationFields },
    },
    async (input) => text(await tools.setProjectSkill(scope(), input)),
  )

  server.registerTool(
    'get_workflow',
    {
      description:
        'Lit le workflow d’un projet : colonnes dans l’ordre (id, titre, profil d’agent, ' +
        'autoStart, onSuccess, onBlocking, chat, nombre de tickets), colonnes d’entrée et de ' +
        'fin, et le harnais de chaque profil.',
      inputSchema: { project: Project },
    },
    async ({ project }) => text(await tools.getWorkflow(scope(), project)),
  )

  server.registerTool(
    'list_workflow_templates',
    {
      description: 'Liste les modèles de workflow (standard, fast, audit, docs, manual).',
      inputSchema: {},
    },
    () => text(tools.listWorkflowTemplates()),
  )

  server.registerTool(
    'set_workflow',
    {
      description:
        'Remplace le workflow complet d’un projet, ou applique un modèle. Les tickets des ' +
        'colonnes retirées vont où columnMoves le dit, sans démarrer d’agent : sans destination, ' +
        `le changement est refusé. ${UNDO}`,
      inputSchema: {
        workflow: WorkflowInput.optional().describe(
          'Workflow complet : columns dans l’ordre, entry (arrivée des tickets), done (fin)',
        ),
        template: z.enum(WorkflowTemplateId).optional().describe('Modèle à appliquer'),
        columnMoves: z
          .record(ColumnId, ColumnId)
          .optional()
          .describe('Colonne retirée → colonne où vont ses tickets'),
        defaultAgents: DefaultAgents.optional().describe('Harnais de chaque profil (id → harnais)'),
        project: Project,
      },
    },
    async (input) => text(await tools.setWorkflow(scope(), input)),
  )
}
