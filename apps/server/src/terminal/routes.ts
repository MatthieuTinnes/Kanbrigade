import { ForgeKind, HarnessId } from '@kanbrigade/shared'
import type { WebSocket } from '@fastify/websocket'
import type { FastifyPluginAsync } from 'fastify'
import { spawn } from 'node-pty'
import { z } from 'zod'
import { ForgeCliService } from '../forges/forge-clis.js'
import { HarnessService } from '../harnesses/harness-service.js'
import type { RunService } from '../runs/run-service.js'

const ClientMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('input'), data: z.string() }),
  z.object({
    type: z.literal('resize'),
    cols: z.number().int().min(10).max(500),
    rows: z.number().int().min(5).max(200),
  }),
])

/**
 * tmux terminals: the sync mode of a run, the login of a harness or of `gh`/`glab`.
 * Each tab opens its own `tmux attach` client in a PTY. Closing the tab
 * detaches the client, the session goes on.
 */
export const terminalRoutes: FastifyPluginAsync<{
  runs: RunService
  harnesses: HarnessService
  clis: ForgeCliService
}> = async (app, { runs, harnesses, clis }) => {
  app.get<{ Params: { id: string } }>(
    '/ws/terminal/:id',
    { websocket: true },
    (socket, request) => {
      const run = runs.get(request.params.id)
      if (run.mode !== 'sync' || !run.tmuxSession) {
        socket.close(4404, 'Aucune session tmux pour cette exécution')
        return
      }
      attach(socket, run.tmuxSession, run.workdir ?? process.cwd())
    },
  )

  app.get<{ Params: { id: string } }>(
    '/ws/harnesses/:id/login',
    { websocket: true },
    async (socket, request) => {
      const id = HarnessId.safeParse(request.params.id)
      if (!id.success || !(await harnesses.loginAlive(id.data, request.user!.id))) {
        socket.close(4404, 'Aucune connexion en cours pour ce harnais')
        return
      }
      attach(socket, HarnessService.loginSession(id.data, request.user!.id), process.cwd())
    },
  )

  app.get<{ Params: { forge: string } }>(
    '/ws/forges/:forge/login',
    { websocket: true },
    async (socket, request) => {
      const forge = ForgeKind.safeParse(request.params.forge)
      if (!forge.success || !(await clis.loginAlive(forge.data, request.user!.id))) {
        socket.close(4404, 'Aucune connexion en cours pour cette forge')
        return
      }
      attach(socket, ForgeCliService.loginSession(forge.data, request.user!.id), process.cwd())
    },
  )
}

function attach(socket: WebSocket, session: string, cwd: string) {
  const pty = spawn('tmux', ['attach-session', '-t', `=${session}`], {
    name: 'xterm-256color',
    cols: 120,
    rows: 34,
    cwd,
    env: { ...process.env, TERM: 'xterm-256color' } as Record<string, string>,
  })
  pty.onData((data) => socket.send(data))
  pty.onExit(() => socket.close(1000, 'Session détachée'))

  socket.on('message', (raw: Buffer) => {
    const message = ClientMessage.safeParse(JSON.parse(raw.toString()))
    if (!message.success) return
    if (message.data.type === 'input') pty.write(message.data.data)
    else pty.resize(message.data.cols, message.data.rows)
  })
  socket.on('close', () => pty.kill())
}
