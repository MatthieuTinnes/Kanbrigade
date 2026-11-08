import { describe, expect, it } from 'vitest'
import { DEFAULT_ROLE_PROMPTS, resolveRolePrompt } from './agent-prompts.js'

describe('resolveRolePrompt', () => {
  const dev = { id: 'dev', prompt: 'Profile dev prompt' }
  const spec = { id: 'spec', prompt: '' }

  it('prefers the project, then the profile, then the built-in default', () => {
    expect(resolveRolePrompt(dev, { dev: 'Project dev prompt' }, 'fr')).toBe('Project dev prompt')
    expect(resolveRolePrompt(dev, {}, 'fr')).toBe('Profile dev prompt')
    expect(resolveRolePrompt(spec, {}, 'fr')).toBe(DEFAULT_ROLE_PROMPTS.fr.spec)
  })

  it('treats blank prompts as empty and trims custom ones', () => {
    expect(resolveRolePrompt({ id: 'spec', prompt: '  \n' }, { spec: '\t' }, 'fr')).toBe(
      DEFAULT_ROLE_PROMPTS.fr.spec,
    )
    expect(resolveRolePrompt({ id: 'dev', prompt: '  App dev\n' }, {}, 'fr')).toBe('App dev')
  })

  it('uses the default of the locale, and has none for a custom profile', () => {
    expect(resolveRolePrompt(spec, {}, 'en')).toBe(DEFAULT_ROLE_PROMPTS.en.spec)
    expect(resolveRolePrompt({ id: 'audit', prompt: '' }, {}, 'en')).toBe('')
  })
})
