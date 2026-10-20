import type { FastifyPluginAsync } from 'fastify'
import { spawn } from 'node-pty'
import { z } from 'zod'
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
 * Terminal du mode synchrone : chaque onglet ouvre son propre client `tmux attach`
 * dans un PTY. Fermer l'onglet détache le client, la session continue.
 */
export const terminalRoutes: FastifyPluginAsync<{ runs: RunService }> = async (app, { runs }) => {
  app.get<{ Params: { id: string } }>(
    '/ws/terminal/:id',
    { websocket: true },
    (socket, request) => {
      const run = runs.get(request.params.id)
      if (run.mode !== 'sync' || !run.tmuxSession) {
        socket.close(4404, 'Aucune session tmux pour cette exécution')
        return
      }
      const pty = spawn('tmux', ['attach-session', '-t', `=${run.tmuxSession}`], {
        name: 'xterm-256color',
        cols: 120,
        rows: 34,
        cwd: run.workdir ?? process.cwd(),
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
    },
  )
}
