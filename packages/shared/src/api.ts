import { z } from 'zod'
import { ColumnId } from './column.js'
import { Ticket } from './ticket.js'

export const CreateTicketBody = z.object({
  title: z.string().min(1),
  body: z.string().default(''),
  status: ColumnId.default('backlog'),
})
export type CreateTicketBody = z.input<typeof CreateTicketBody>

export const UpdateTicketBody = Ticket.pick({
  title: true,
  status: true,
  position: true,
  branch: true,
  prUrl: true,
  body: true,
}).partial()
export type UpdateTicketBody = z.infer<typeof UpdateTicketBody>

export const ApiError = z.object({
  error: z.string(),
})
export type ApiError = z.infer<typeof ApiError>

export const TicketDiff = z.object({
  branch: z.string(),
  base: z.string(),
  files: z.array(z.object({ path: z.string(), additions: z.number(), deletions: z.number() })),
  patch: z.string(),
})
export type TicketDiff = z.infer<typeof TicketDiff>
