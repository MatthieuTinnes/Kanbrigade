import { Ticket, type CreateTicketBody, type UpdateTicketBody } from '@kanbrigade/shared'
import { z, type ZodType } from 'zod'

async function request<T>(schema: ZodType<T>, path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: init?.body ? { 'content-type': 'application/json' } : undefined,
  })
  if (!response.ok) throw new Error(`${init?.method ?? 'GET'} ${path} : ${response.status}`)
  return schema.parse(response.status === 204 ? null : await response.json())
}

export const api = {
  listTickets: () => request(z.array(Ticket), '/tickets'),
  getTicket: (id: number) => request(Ticket, `/tickets/${id}`),
  createTicket: (body: CreateTicketBody) =>
    request(Ticket, '/tickets', { method: 'POST', body: JSON.stringify(body) }),
  updateTicket: (id: number, body: UpdateTicketBody) =>
    request(Ticket, `/tickets/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteTicket: (id: number) => request(z.null(), `/tickets/${id}`, { method: 'DELETE' }),
}
