// Fake ACP harness for the AcpRunner tests: replays a typical turn depending on the prompt.
import { Readable, Writable } from 'node:stream'
import * as acp from '@agentclientprotocol/sdk'

const cancelled = new Set()
let waitCancel
/** A prompt with `USAGE` makes every following simple turn report its tokens. */
let reportUsage = false
let turns = 0
/** MCP servers of the last `session/new` or `session/resume`. */
let mcpServers = []
/** Session options; like Claude's, the efforts on offer depend on the model. */
let config = { model: 'petit', effort: 'default' }
const EFFORTS = { grand: ['default', 'low', 'high'] }

const configOptions = () => [
  {
    type: 'select',
    id: 'model',
    name: 'Modèle',
    category: 'model',
    currentValue: config.model,
    options: [
      { value: 'petit', name: 'Petit' },
      { value: 'grand', name: 'Grand' },
    ],
  },
  ...(EFFORTS[config.model]
    ? [
        {
          type: 'select',
          id: 'effort',
          name: 'Effort',
          category: 'thought_level',
          currentValue: config.effort,
          options: EFFORTS[config.model].map((value) => ({ value, name: value })),
        },
      ]
    : []),
]

const say = (client, sessionId, text) =>
  client.notify('session/update', {
    sessionId,
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
  })

acp
  .agent({ name: 'fake' })
  .onRequest('initialize', () => ({
    protocolVersion: acp.PROTOCOL_VERSION,
    agentCapabilities: { sessionCapabilities: { resume: {} }, mcpCapabilities: { http: true } },
  }))
  .onRequest('session/new', ({ params }) => {
    mcpServers = params.mcpServers
    config = { model: 'petit', effort: 'default' }
    return { sessionId: 'fake-session', configOptions: configOptions() }
  })
  .onRequest('session/resume', ({ params }) => {
    mcpServers = params.mcpServers
    return {}
  })
  .onRequest('session/set_config_option', ({ params }) => {
    if (params.configId === 'effort' && !EFFORTS[config.model]?.includes(params.value)) {
      throw new Error(`Unknown effort ${params.value}`)
    }
    config =
      params.configId === 'model'
        ? { model: params.value, effort: 'default' }
        : { ...config, effort: params.value }
    return { configOptions: configOptions() }
  })
  .onNotification('session/cancel', ({ params }) => {
    cancelled.add(params.sessionId)
    waitCancel?.()
  })
  .onRequest('session/prompt', async ({ params, client }) => {
    const { sessionId } = params
    const text = params.prompt.map((b) => b.text ?? '').join('')
    if (text.includes('SCENARIO:slow')) {
      await say(client, sessionId, 'Je réfléchis longuement.')
      await new Promise((resolve) => (waitCancel = resolve))
      return { stopReason: 'cancelled' }
    }
    if (text.includes('SCENARIO:config')) {
      await say(client, sessionId, `CONFIG ${config.model} ${config.effort}`)
      return { stopReason: 'end_turn' }
    }
    if (text.includes('SCENARIO:mcp')) {
      await say(client, sessionId, `MCP ${JSON.stringify(mcpServers)}`)
      return { stopReason: 'end_turn' }
    }
    if (text.includes('SCENARIO:external')) {
      const permission = await client.request('session/request_permission', {
        sessionId,
        toolCall: { toolCallId: 't3', title: 'mcp__jira__create_issue', kind: 'other' },
        options: [
          { optionId: 'yes', name: 'Autoriser', kind: 'allow_once' },
          { optionId: 'no', name: 'Refuser', kind: 'reject_once' },
        ],
      })
      const allowed =
        permission.outcome.outcome === 'selected' && permission.outcome.optionId === 'yes'
      await say(client, sessionId, `Jira ${allowed ? 'accordé' : 'refusé'}`)
      return { stopReason: 'end_turn' }
    }
    if (!text.includes('SCENARIO:')) {
      await say(client, sessionId, `Reçu : ${text}`)
      if (text.includes('USAGE')) reportUsage = true
      if (!reportUsage) return { stopReason: 'end_turn' }
      turns += 1
      // Per-turn usage; only the first turn has cache and thought details.
      const usage =
        turns === 1
          ? {
              inputTokens: 1000,
              outputTokens: 200,
              cachedReadTokens: 5000,
              cachedWriteTokens: 300,
              thoughtTokens: 50,
              totalTokens: 6550,
            }
          : { inputTokens: 500, outputTokens: 100, totalTokens: 600 }
      return { stopReason: 'end_turn', usage }
    }

    await say(client, sessionId, 'Je lis le ticket.')
    await client.notify('session/update', {
      sessionId,
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 't1',
        title: 'mcp__kanbrigade__get_ticket',
        kind: 'other',
        status: 'completed',
        rawInput: {},
      },
    })
    const permission = await client.request('session/request_permission', {
      sessionId,
      toolCall: { toolCallId: 't2', title: 'Write hello.txt', kind: 'edit' },
      options: [
        { optionId: 'yes', name: 'Autoriser', kind: 'allow_once' },
        { optionId: 'no', name: 'Refuser', kind: 'reject_once' },
      ],
    })
    const allowed =
      permission.outcome.outcome === 'selected' && permission.outcome.optionId === 'yes'
    await client.notify('session/update', {
      sessionId,
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 't2',
        title: 'Preparing file…',
        kind: 'edit',
        status: 'pending',
      },
    })
    await client.notify('session/update', {
      sessionId,
      update: {
        sessionUpdate: 'tool_call_update',
        toolCallId: 't2',
        title: 'Write hello.txt',
        status: allowed ? 'completed' : 'failed',
        locations: [{ path: '/repo/hello.txt' }],
      },
    })
    const form = await client.request('elicitation/create', {
      sessionId,
      mode: 'form',
      message: 'Quelle couleur ?',
      requestedSchema: {
        type: 'object',
        properties: {
          question_0: {
            type: 'string',
            title: 'Couleur',
            oneOf: [
              { const: 'rouge', title: 'Rouge' },
              { const: 'bleu', title: 'Bleu' },
            ],
          },
          question_0_custom: { type: 'string', title: 'Autre' },
        },
      },
    })
    await client.notify('session/update', {
      sessionId,
      update: {
        sessionUpdate: 'usage_update',
        used: 10,
        size: 100,
        cost: { amount: 0.25, currency: 'USD' },
      },
    })
    await say(
      client,
      sessionId,
      `Écriture ${allowed ? 'accordée' : 'refusée'} · formulaire ${JSON.stringify(form)}`,
    )
    return { stopReason: 'end_turn' }
  })
  .connect(acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)))
