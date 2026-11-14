import { z } from 'zod'

const ClientMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('input'), data: z.string() }),
  z.object({
    type: z.literal('resize'),
    cols: z.number().int().min(10).max(500),
    rows: z.number().int().min(5).max(200),
  }),
])
export type ClientMessage = z.infer<typeof ClientMessage>

/**
 * Message of a terminal tab; undefined when it is not valid JSON or not a known message. It never
 * throws: an exception in a socket listener would bring the whole server down.
 */
export function parseClientMessage(raw: string): ClientMessage | undefined {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return undefined
  }
  const message = ClientMessage.safeParse(data)
  return message.success ? message.data : undefined
}
