import { DEFAULT_ROLE_MODELS, type Project, type Ticket } from '@kanbrigade/shared'
import { describe, expect, it } from 'vitest'
import { initialPrompt } from './prompts.js'

const project: Project = {
  id: 'carnet',
  name: 'carnet',
  repoUrl: 'git@github.com:moi/carnet.git',
  forge: 'github',
  defaultBranch: 'main',
  ticketStore: 'kanbrigade',
  defaultAgents: { spec: 'claude', dev: 'claude', review: 'claude' },
  models: DEFAULT_ROLE_MODELS,
  mise: true,
  autoRun: false,
  status: 'ready',
  createdAt: '2026-10-20T10:00:00.000Z',
}

const ticket = { id: 1, title: 'Partage par lien', slug: 'partage-par-lien' } as Ticket

describe('initialPrompt', () => {
  it('parle de mise aux agents qui exécutent du code, avec l’échec de son installation', () => {
    const prompt = initialPrompt('dev', project, ticket, undefined, 'node@99 introuvable')
    expect(prompt).toContain('viennent de mise')
    expect(prompt).toContain('`mise install` a échoué avant toi :\nnode@99 introuvable')
    expect(initialPrompt('spec', project, ticket)).not.toContain('mise')
    expect(initialPrompt('review', { ...project, mise: false }, ticket)).not.toContain('mise')
  })
})
