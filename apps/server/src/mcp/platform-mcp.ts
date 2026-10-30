import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { ReviewRemark, type AgentRun } from '@kanbrigade/shared'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import type { RunService } from '../runs/run-service.js'

/**
 * Serveur MCP exposé par la plateforme. Les harnais l'appellent en mode synchrone
 * comme asynchrone : le ticket reste la seule source de vérité. En synchrone, il
 * n'expose pas `ask_user` : l'utilisateur répond aux questions dans le CLI de l'agent.
 * Chaque exécution a son URL `/mcp/<jeton>`, qui identifie le ticket concerné.
 */
export const platformMcpRoutes: FastifyPluginAsync<{ runs: RunService }> = async (
  app,
  { runs },
) => {
  app.all<{ Params: { token: string } }>('/mcp/:token', async (request, reply) => {
    const run = runs.findByMcpToken(request.params.token)
    if (!run) return reply.code(401).send({ error: 'Jeton MCP inconnu' })

    const server = buildServer(runs, run)
    // Mode sans état : un serveur et un transport par requête.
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
const image = (data: string, mimeType: string) => ({
  content: [{ type: 'image' as const, data, mimeType }],
})

function buildServer(runs: RunService, { id: runId, mode }: AgentRun): McpServer {
  const server = new McpServer({ name: 'kanbrigade', version: '0.0.0' })

  server.registerTool(
    'get_ticket',
    {
      description:
        'Lit le ticket de cette exécution (ou un autre ticket du projet) : métadonnées, corps ' +
        'markdown et liste des pièces jointes.',
      inputSchema: {
        id: z.number().int().positive().optional().describe('Autre ticket du projet'),
      },
    },
    async ({ id }) => text(await runs.mcpGetTicket(runId, id)),
  )

  server.registerTool(
    'get_attachment',
    {
      description:
        'Renvoie le contenu d’une pièce jointe du ticket : une image, ou le texte d’un fichier.',
      inputSchema: {
        name: z.string().min(1).describe('Nom de la pièce jointe, tel que listé par get_ticket'),
        id: z.number().int().positive().optional().describe('Autre ticket du projet'),
      },
    },
    async ({ name, id }) => {
      const file = await runs.mcpGetAttachment(runId, name, id)
      return file.kind === 'image' ? image(file.data, file.mimeType) : text(file.text)
    },
  )

  server.registerTool(
    'update_ticket',
    {
      description:
        'Réécrit le corps markdown du ticket de cette exécution (texte complet) et/ou son titre.',
      inputSchema: {
        body: z.string().optional().describe('Nouveau corps markdown complet du ticket'),
        title: z.string().min(1).optional(),
      },
    },
    async (input) => text(await runs.mcpUpdateTicket(runId, input)),
  )

  if (mode === 'async') {
    server.registerTool(
      'ask_user',
      {
        description:
          "Pose une question à l'utilisateur et attend sa réponse (parfois plusieurs heures). " +
          'Propose 2 à 4 options ; il peut aussi répondre librement.',
        inputSchema: {
          question: z.string().min(1),
          options: z
            .array(z.object({ label: z.string(), description: z.string().optional() }))
            .max(4)
            .default([]),
          multiSelect: z.boolean().default(false),
        },
      },
      (input) => text(runs.mcpAskUser(runId, input)),
    )
  }

  server.registerTool(
    'set_pull_request',
    {
      description: 'Enregistre la pull request (ou merge request) ouverte pour ce ticket.',
      inputSchema: { url: z.url() },
    },
    async ({ url }) => text(await runs.mcpSetPullRequest(runId, url)),
  )

  server.registerTool(
    'submit_review',
    {
      description: 'Dépose la review du ticket : un résumé et des remarques précises.',
      inputSchema: {
        summary: z.string().min(1),
        remarks: z.array(ReviewRemark).default([]),
      },
    },
    async (input) => text(await runs.mcpSubmitReview(runId, input)),
  )

  return server
}
