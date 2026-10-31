import { TicketId } from '@kanbrigade/shared'
import { z } from 'zod'

/** Path parameters shared by the routes under `/projects/:projectId`. */
export const ProjectParams = z.object({ projectId: z.string() })

/** Path parameters of the routes under `/projects/:projectId/tickets/:id`. */
export const TicketParams = ProjectParams.extend({ id: TicketId })
