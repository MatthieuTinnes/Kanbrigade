import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { ACTIVE_RUN_STATUSES, HttpUrl, ReviewRemark, type AgentRun } from '@kanbrigade/shared'
import type { FastifyPluginAsync } from 'fastify'
import { VERSION } from '../lib/version.js'
import { z } from 'zod'
import { profileTools } from '../agents/prompts.js'
import type { RunService } from '../runs/run-service.js'

/**
 * MCP server exposed by the platform. The harnesses call it in sync mode as in async
 * mode: the ticket remains the single source of truth. Each run gets the tools of its agent
 * profile; in sync mode, never `ask_user`: the user answers the questions in the agent's CLI.
 * Each run has its own `/mcp/<token>` URL, which identifies the ticket concerned.
 */
export const platformMcpRoutes: FastifyPluginAsync<{ runs: RunService }> = async (
  app,
  { runs },
) => {
  app.all<{ Params: { token: string } }>('/mcp/:token', async (request, reply) => {
    const run = runs.findByMcpToken(request.params.token)
    if (!run) return reply.code(401).send({ error: 'Jeton MCP inconnu' })
    // The token lives as long as its run: a finished run's agent changes nothing anymore.
    if (!ACTIVE_RUN_STATUSES.includes(run.status)) {
      return reply.code(401).send({ error: 'Exécution terminée : jeton MCP expiré' })
    }

    const server = buildServer(runs, run)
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
const image = (data: string, mimeType: string) => ({
  content: [{ type: 'image' as const, data, mimeType }],
})

function buildServer(runs: RunService, run: AgentRun): McpServer {
  const { id: runId, mode } = run
  const server = new McpServer({ name: 'kanbrigade', version: VERSION })
  const tools = new Set(profileTools(runs.profile(run.projectId, run.role), mode))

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

  if (tools.has('update_ticket')) {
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
  }

  if (tools.has('ask_user')) {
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

  if (tools.has('set_pull_request')) {
    server.registerTool(
      'set_pull_request',
      {
        description: 'Enregistre la pull request (ou merge request) ouverte pour ce ticket.',
        inputSchema: { url: HttpUrl },
      },
      async ({ url }) => text(await runs.mcpSetPullRequest(runId, url)),
    )
  }

  if (tools.has('submit_review')) {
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
  }

  return server
}
