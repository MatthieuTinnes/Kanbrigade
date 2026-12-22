import {
  AutomationInput,
  DEFAULT_WORKFLOW,
  templateWorkflow,
  type Automation,
} from '@kanbrigade/shared'
import { describe, expect, it } from 'vitest'
import { profileUses } from './workflow'

const rule = (name: string, value: object) =>
  ({
    ...AutomationInput.parse({ name, trigger: { type: 'schedule' }, ...value }),
    id: name,
  }) as Automation

describe('profileUses', () => {
  const projects = [
    { id: 'a', name: 'Alpha', workflow: DEFAULT_WORKFLOW },
    { id: 'b', name: 'Beta', workflow: templateWorkflow('audit') },
  ]
  const rules = {
    a: [
      rule('audit', { actions: [{ type: 'agent' }] }),
      rule('off', { actions: [{ type: 'agent' }], enabled: false }),
      rule('merge', { actions: [{ type: 'merge' }] }),
      // The agent is the one of the ticket's column.
      rule('ticket', { actions: [{ type: 'agent' }], ticket: { mode: 'create', column: 'dev' } }),
    ],
  }
  const uses = (role: string) => {
    const { columns, automations } = profileUses(role, projects, rules)
    return [
      columns.map((c) => `${c.project}/${c.column.id}`),
      automations.map((a) => `${a.project}/${a.automation.id}`),
    ]
  }

  it('finds the columns and the automations that launch a profile', () => {
    expect(uses('dev')).toEqual([['Alpha/dev', 'Beta/dev'], []])
    expect(uses('security-audit')).toEqual([['Beta/security'], []])
    expect(uses('analyst')).toEqual([[], ['Alpha/audit', 'Alpha/off']])
    expect(uses('docs')).toEqual([[], []])
  })
})
