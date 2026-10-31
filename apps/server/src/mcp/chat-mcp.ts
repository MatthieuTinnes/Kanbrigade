import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CHAT_COLUMNS, ColumnId } from '@kanbrigade/shared'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import type { ChatService } from '../chat/chat-service.js'

/**
 * Platform MCP server of the chat agent, at `/mcp/chat/<token>`: one URL per conversation,
 * which identifies its project. The agent reads every ticket of the project, and creates or
 * edits tickets in the columns where no agent starts.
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
const ChatStatus = z
  .enum(CHAT_COLUMNS)
  .describe('backlog : Backlog ; ready : Prêt (spec faite, prêt pour le dev)')

function buildServer(chat: ChatService, id: string): McpServer {
  const server = new McpServer({ name: 'kanbrigade', version: '0.0.0' })

  server.registerTool(
    'list_tickets',
    {
      description: 'Liste les tickets du projet par colonne : numéro et titre.',
      inputSchema: { status: ColumnId.optional().describe('Une seule colonne') },
    },
    async ({ status }) => text(await chat.mcpListTickets(id, status)),
  )

  server.registerTool(
    'get_ticket',
    {
      description:
        'Lit un ticket du projet : métadonnées, corps markdown et liste des pièces jointes.',
      inputSchema: { id: TicketNumber },
    },
    async ({ id: ticketId }) => text(await chat.mcpGetTicket(id, ticketId)),
  )

  server.registerTool(
    'get_attachment',
    {
      description:
        'Renvoie le contenu d’une pièce jointe d’un ticket : une image, ou le texte d’un fichier.',
      inputSchema: {
        id: TicketNumber,
        name: z.string().min(1).describe('Nom de la pièce jointe, tel que listé par get_ticket'),
      },
    },
    async ({ id: ticketId, name }) => {
      const file = await chat.mcpGetAttachment(id, ticketId, name)
      return file.kind === 'image'
        ? { content: [{ type: 'image' as const, data: file.data, mimeType: file.mimeType }] }
        : text(file.text)
    },
  )

  server.registerTool(
    'create_ticket',
    {
      description:
        'Crée un ticket dans le projet, en Backlog par défaut. L’utilisateur peut annuler la création.',
      inputSchema: {
        title: z.string().trim().min(1).describe('Titre court, à l’impératif'),
        body: z.string().default('').describe('Corps markdown du ticket'),
        status: ChatStatus.default('backlog'),
      },
    },
    async (input) => text(await chat.mcpCreateTicket(id, input)),
  )

  server.registerTool(
    'update_ticket',
    {
      description:
        'Réécrit le titre et/ou le corps markdown (texte complet) d’un ticket, ou le passe de ' +
        'Backlog à Prêt et inversement. L’utilisateur peut annuler la modification.',
      inputSchema: {
        id: TicketNumber,
        title: z.string().trim().min(1).optional(),
        body: z.string().optional().describe('Nouveau corps markdown complet du ticket'),
        status: ChatStatus.optional(),
      },
    },
    async (input) => text(await chat.mcpUpdateTicket(id, input)),
  )

  return server
}
