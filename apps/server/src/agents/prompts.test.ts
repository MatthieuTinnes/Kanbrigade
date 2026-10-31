import {
  DEFAULT_AGENT_PROMPTS,
  DEFAULT_GIT_SETTINGS,
  DEFAULT_PROJECT_GIT,
  DEFAULT_PROJECT_PREVIEW,
  DEFAULT_ROLE_MODELS,
  DEFAULT_ROLE_PROMPTS,
  type Project,
  type Ticket,
} from '@kanbrigade/shared'
import { describe, expect, it } from 'vitest'
import { initialPrompt, systemPrompt } from './prompts.js'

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
  git: DEFAULT_PROJECT_GIT,
  agentPrompts: DEFAULT_AGENT_PROMPTS,
  android: false,
  preview: DEFAULT_PROJECT_PREVIEW,
  autoRun: false,
  autoReview: '',
  status: 'ready',
  createdAt: '2026-10-20T10:00:00.000Z',
}

const ticket = { id: 1, title: 'Partage par lien', slug: 'partage-par-lien' } as Ticket

describe('initialPrompt', () => {
  it('parle de mise aux agents qui exécutent du code, avec l’échec de son installation', () => {
    const prompt = initialPrompt('dev', project, ticket, undefined, 'node@99 introuvable')
    expect(prompt).toContain('viennent de mise')
    expect(prompt).toContain(
      'La préparation des outils du projet a échoué avant toi :\nnode@99 introuvable',
    )
    expect(initialPrompt('spec', project, ticket)).not.toContain('mise')
    expect(initialPrompt('review', { ...project, mise: false }, ticket)).not.toContain('mise')
  })

  it('parle du SDK Android aux agents dev et review d’un projet Android', () => {
    const android = { ...project, mise: false, android: true }
    expect(initialPrompt('dev', android, ticket)).toContain('$ANDROID_HOME')
    expect(initialPrompt('review', android, ticket)).toContain('./gradlew testDebugUnitTest')
    // Seul l'agent dev construit l'APK servi par QR code.
    expect(initialPrompt('dev', android, ticket)).toContain('par QR code')
    expect(initialPrompt('review', android, ticket)).not.toContain('par QR code')
    expect(initialPrompt('spec', android, ticket)).not.toContain('ANDROID_HOME')
    expect(initialPrompt('dev', project, ticket)).not.toContain('ANDROID_HOME')
  })

  it('fait reprendre la pull request existante à l’agent dev', () => {
    const prUrl = 'https://github.com/moi/carnet/pull/7'
    const prompt = initialPrompt('dev', project, { ...ticket, prUrl })
    expect(prompt).toContain(`La pull request existe déjà (${prUrl})`)
    expect(prompt).not.toContain('ouvre la pull request')
    expect(initialPrompt('dev', project, ticket)).toContain('ouvre la pull request')
  })
})

describe('systemPrompt', () => {
  it('donne à l’agent dev le format et la langue des commits et de la PR', () => {
    const prompt = systemPrompt('dev', 'async', {
      ...DEFAULT_GIT_SETTINGS,
      commitFormat: 'gitmoji',
    })
    expect(prompt).toContain('format des messages de commit : gitmoji')
    expect(prompt).toContain('description de la pull request dans cette langue : anglais')
    expect(systemPrompt('review', 'async', DEFAULT_GIT_SETTINGS)).not.toContain('Conventions git')
  })

  it('lists the attachment tool in both modes', () => {
    for (const mode of ['async', 'sync'] as const) {
      expect(systemPrompt('spec', mode, DEFAULT_GIT_SETTINGS)).toContain('- get_attachment :')
    }
  })
})

describe('systemPrompt with a custom role prompt', () => {
  it('replaces the role block but keeps the common block and the git conventions', () => {
    const custom = 'You are the dev agent of this team. Always write tests first.'
    for (const mode of ['async', 'sync'] as const) {
      const prompt = systemPrompt('dev', mode, DEFAULT_GIT_SETTINGS, custom)
      expect(prompt).toContain(custom)
      expect(prompt).not.toContain(DEFAULT_ROLE_PROMPTS.dev)
      expect(prompt).toContain('Le serveur MCP « kanbrigade »')
      expect(prompt).toContain('Réponds et rédige en français.')
      expect(prompt).toContain('Conventions git')
    }
    expect(systemPrompt('review', 'async', DEFAULT_GIT_SETTINGS)).toContain(
      DEFAULT_ROLE_PROMPTS.review,
    )
  })
})
