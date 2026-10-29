import { describe, expect, it } from 'vitest'
import { DEFAULT_AGENT_PROMPTS, DEFAULT_ROLE_PROMPTS, resolveRolePrompt } from './agent-prompts.js'

describe('resolveRolePrompt', () => {
  const app = { ...DEFAULT_AGENT_PROMPTS, dev: 'App dev prompt', review: 'App review prompt' }
  const project = { ...DEFAULT_AGENT_PROMPTS, dev: 'Project dev prompt' }

  it('prefers the project, then the application, then the default', () => {
    expect(resolveRolePrompt('dev', app, project)).toBe('Project dev prompt')
    expect(resolveRolePrompt('review', app, project)).toBe('App review prompt')
    expect(resolveRolePrompt('spec', app, project)).toBe(DEFAULT_ROLE_PROMPTS.spec)
  })

  it('treats blank prompts as empty and trims custom ones', () => {
    const blank = { spec: '  \n', dev: '\t', review: ' ' }
    expect(resolveRolePrompt('spec', blank, blank)).toBe(DEFAULT_ROLE_PROMPTS.spec)
    expect(resolveRolePrompt('dev', { ...blank, dev: '  App dev\n' }, blank)).toBe('App dev')
  })
})
