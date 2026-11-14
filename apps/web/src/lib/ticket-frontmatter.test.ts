import type { TicketMeta } from '@kanbrigade/shared'
import { describe, expect, it } from 'vitest'
import { frontmatterLines, frontmatterText } from './ticket-frontmatter'

const meta: TicketMeta = {
  id: 42,
  title: 'Ajouter la connexion SSO',
  status: 'review',
  position: 3,
  branch: 'ticket/42-ajouter-la-connexion-sso',
  prUrl: 'https://github.com/acme/app/pull/87',
  createdAt: '2026-11-09T14:32:08.000Z',
  updatedAt: '2026-11-14T09:47:21.000Z',
}

describe('frontmatterText', () => {
  it('writes the fields like the ticket file, optional empty ones left out', () => {
    expect(frontmatterText(meta)).toBe(
      [
        '---',
        'id: 42',
        'title: Ajouter la connexion SSO',
        'status: review',
        'position: 3',
        'branch: ticket/42-ajouter-la-connexion-sso',
        "prUrl: 'https://github.com/acme/app/pull/87'",
        "createdAt: '2026-11-09T14:32:08.000Z'",
        "updatedAt: '2026-11-14T09:47:21.000Z'",
        '---',
      ].join('\n'),
    )
  })

  it('keeps doneAt and archivedAt when set', () => {
    const keys = frontmatterLines({
      ...meta,
      doneAt: '2026-11-15T10:00:00.000Z',
      archivedAt: '2026-11-22T10:00:00.000Z',
    }).map((line) => line.key)
    expect(keys.slice(-2)).toEqual(['doneAt', 'archivedAt'])
  })

  it('quotes the titles YAML would misread', () => {
    const title = (value: string) =>
      frontmatterLines({ ...meta, title: value }).find((line) => line.key === 'title')!.value
    expect(title('Fix: SSO #1')).toBe("'Fix: SSO #1'")
    expect(title("L'accueil")).toBe("L'accueil")
    expect(title("'quoted'")).toBe("'''quoted'''")
    expect(title('2024')).toBe("'2024'")
    expect(title('yes')).toBe("'yes'")
    expect(title('- list')).toBe("'- list'")
  })
})
