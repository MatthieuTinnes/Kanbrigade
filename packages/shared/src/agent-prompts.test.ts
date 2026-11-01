import { describe, expect, it } from 'vitest'
import { DEFAULT_AGENT_PROMPTS, DEFAULT_ROLE_PROMPTS, resolveRolePrompt } from './agent-prompts.js'

describe('resolveRolePrompt', () => {
  const app = { ...DEFAULT_AGENT_PROMPTS, dev: 'App dev prompt', review: 'App review prompt' }
  const project = { ...DEFAULT_AGENT_PROMPTS, dev: 'Project dev prompt' }

  it('prefers the project, then the application, then the default', () => {
    expect(resolveRolePrompt('dev', app, project, 'fr')).toBe('Project dev prompt')
    expect(resolveRolePrompt('review', app, project, 'fr')).toBe('App review prompt')
    expect(resolveRolePrompt('spec', app, project, 'fr')).toBe(DEFAULT_ROLE_PROMPTS.fr.spec)
  })

  it('treats blank prompts as empty and trims custom ones', () => {
    const blank = { spec: '  \n', dev: '\t', review: ' ' }
    expect(resolveRolePrompt('spec', blank, blank, 'fr')).toBe(DEFAULT_ROLE_PROMPTS.fr.spec)
    expect(resolveRolePrompt('dev', { ...blank, dev: '  App dev\n' }, blank, 'fr')).toBe('App dev')
  })

  it('uses the default of the locale, and custom prompts whatever the locale', () => {
    expect(resolveRolePrompt('spec', app, project, 'en')).toBe(DEFAULT_ROLE_PROMPTS.en.spec)
    expect(resolveRolePrompt('dev', app, project, 'en')).toBe('Project dev prompt')
  })
})
