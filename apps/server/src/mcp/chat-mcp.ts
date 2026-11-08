import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { ColumnId } from '@kanbrigade/shared'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import type { ChatService } from '../chat/chat-service.js'

/**
 * Platform MCP server of the chat agent, at `/mcp/chat/<token>`: one URL per conversation,
 * which identifies its project. The agent reads the tickets of every project, and creates or
 * edits tickets in the columns where no agent starts. Without `project`, the ticket tools aim at
 * the conversation's project.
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
  const server = new McpServer({ name: 'kanbrigade', version: '0.0.0' })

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

  return server
}
