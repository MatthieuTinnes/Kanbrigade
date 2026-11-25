import { z } from 'zod'
import { ColumnId } from './column.js'
import { ErrorParamValues } from './errors.js'
import { Ticket } from './ticket.js'

export const CreateTicketBody = z.object({
  title: z.string().min(1),
  body: z.string().default(''),
  /** Absent: the entry column of the project's workflow. */
  status: ColumnId.optional(),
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

/**
 * Error answer of the API: `code` (see `ERROR_MESSAGES`) and `params` for the client to
 * translate; `error`: the English text, for logs and scripts.
 */
export const ApiError = z.object({
  error: z.string(),
  code: z.string().optional(),
  params: ErrorParamValues.optional(),
})
export type ApiError = z.infer<typeof ApiError>

/** Terminal session where the user logs a CLI in (forge CLI or harness). */
export const LoginSession = z.object({
  session: z.string(),
})
export type LoginSession = z.infer<typeof LoginSession>

export const TicketDiff = z.object({
  branch: z.string(),
  base: z.string(),
  files: z.array(z.object({ path: z.string(), additions: z.number(), deletions: z.number() })),
  patch: z.string(),
})
export type TicketDiff = z.infer<typeof TicketDiff>
