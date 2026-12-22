import { describe, expect, it } from 'vitest'
import {
  BUILTIN_PROFILE_IDS,
  BUILTIN_PROFILES,
  profileName,
  withBuiltinProfiles,
  type AgentProfile,
} from './agent-profile.js'
import { defaultRolePrompt } from './agent-prompts.js'
import { workflowRoles } from './column.js'
import { WORKFLOW_TEMPLATES } from './workflow-templates.js'

describe('built-in profiles', () => {
  it.each(BUILTIN_PROFILE_IDS)('%s has a default prompt in each language', (id) => {
    expect(defaultRolePrompt(id, 'fr')).toContain("Tu es l'agent")
    expect(defaultRolePrompt(id, 'en')).toMatch(/^You are the .*agent/)
  })

  it('are the only ones the workflow templates name', () => {
    const roles = Object.values(WORKFLOW_TEMPLATES).flatMap(workflowRoles)
    expect(roles.filter((role) => !BUILTIN_PROFILE_IDS.includes(role))).toEqual([])
  })
})

describe('withBuiltinProfiles', () => {
  const analyst = BUILTIN_PROFILES.find((p) => p.id === 'analyst')!
  const spec = BUILTIN_PROFILES.find((p) => p.id === 'spec')!
  const on = (id: string, model: string, harness?: AgentProfile['harness']) => ({
    ...spec,
    id,
    model,
    ...(harness && { harness }),
  })
  const added = (...library: AgentProfile[]) =>
    withBuiltinProfiles(library).find((p) => p.id === 'analyst')

  it('puts the built-in profiles first, in their order, and keeps the others', () => {
    const library = [on('custom', ''), on('review', 'opus'), on('spec', 'haiku')]
    const profiles = withBuiltinProfiles(library)
    expect(profiles.map((p) => p.id)).toEqual([...BUILTIN_PROFILE_IDS, 'custom'])
    expect(profiles[0]).toBe(library[2])
  })

  it('gives a missing one the harness and model every profile has, else its own', () => {
    expect(added(on('spec', 'haiku', 'claude'), on('dev', 'haiku', 'claude'))).toEqual({
      ...analyst,
      model: 'haiku',
      harness: 'claude',
    })
    expect(added()).toEqual(analyst)
    expect(added(on('spec', 'haiku'), on('dev', 'opus'))).toEqual(analyst)
    expect(added(on('spec', 'haiku', 'claude'), on('dev', 'haiku', 'codex'))).toEqual(analyst)
  })
})

describe('profileName', () => {
  it('follows the language until the profile is renamed', () => {
    const audit = { id: 'security-audit', name: 'Security audit' }
    expect(profileName(audit, 'fr')).toBe('Audit sécurité')
    expect(profileName(audit, 'en')).toBe('Security audit')
    expect(profileName({ ...audit, name: 'Pentest' }, 'fr')).toBe('Pentest')
    expect(profileName({ id: 'custom', name: 'Security audit' }, 'fr')).toBe('Security audit')
    expect(profileName({ id: 'dev', name: 'Dev' }, 'fr')).toBe('Dev')
  })
})
