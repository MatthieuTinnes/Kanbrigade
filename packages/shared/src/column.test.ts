import { describe, expect, it } from 'vitest'
import { codeColumns, BUILTIN_PROFILES, presetProfiles } from './agent-profile.js'
import {
  boardColumn,
  columnTitle,
  DEFAULT_WORKFLOW,
  nextColumn,
  Workflow,
  workflowRoles,
} from './column.js'
import { templateWorkflow, WORKFLOW_TEMPLATES } from './workflow-templates.js'

describe('Workflow', () => {
  it('accepts the default workflow and every template', () => {
    expect(Workflow.safeParse(DEFAULT_WORKFLOW).success).toBe(true)
    for (const workflow of Object.values(WORKFLOW_TEMPLATES)) {
      expect(Workflow.safeParse(workflow).success).toBe(true)
    }
  })

  it('refuses duplicate ids, unknown targets and an agent in the end column', () => {
    const columns = DEFAULT_WORKFLOW.columns
    const parse = (workflow: Partial<Workflow>) =>
      Workflow.safeParse({ ...DEFAULT_WORKFLOW, ...workflow }).success
    expect(parse({ columns: [...columns, columns[0]!] })).toBe(false)
    expect(parse({ entry: 'nowhere' })).toBe(false)
    expect(parse({ done: 'backlog' })).toBe(false)
    expect(
      parse({ columns: columns.map((c) => (c.id === 'dev' ? { ...c, onSuccess: 'qa' } : c)) }),
    ).toBe(false)
    expect(
      parse({ columns: columns.map((c) => (c.id === 'done' ? { ...c, agent: 'dev' } : c)) }),
    ).toBe(false)
  })

  it('keeps the chat agent away from columns that start an agent by themselves', () => {
    const columns = DEFAULT_WORKFLOW.columns.map((c) =>
      c.id === 'spec' ? { ...c, chat: true } : c,
    )
    expect(Workflow.safeParse({ ...DEFAULT_WORKFLOW, columns }).success).toBe(false)
  })
})

describe('workflow helpers', () => {
  it('titles a column from its own title, else from its id', () => {
    expect(columnTitle({ id: 'ready', title: '' }, 'fr')).toBe('Prêt')
    expect(columnTitle({ id: 'ready', title: '' }, 'en')).toBe('Ready')
    expect(columnTitle({ id: 'qa', title: ' QA ' }, 'en')).toBe('QA')
    expect(columnTitle({ id: 'qa', title: '' }, 'en')).toBe('qa')
  })

  it('finds the next column and the column of an unknown status', () => {
    expect(nextColumn(DEFAULT_WORKFLOW, 'ready')?.id).toBe('dev')
    expect(nextColumn(DEFAULT_WORKFLOW, 'done')).toBeUndefined()
    expect(boardColumn(DEFAULT_WORKFLOW, 'gone')).toBe('backlog')
    expect(boardColumn(DEFAULT_WORKFLOW, 'review')).toBe('review')
  })

  it('lists the profiles a workflow launches, once each', () => {
    expect(workflowRoles(DEFAULT_WORKFLOW)).toEqual(['spec', 'dev', 'review'])
    expect(workflowRoles(templateWorkflow('audit'))).toEqual([
      'spec',
      'dev',
      'review',
      'security-audit',
    ])
  })

  it('polls the forge from the first column that pushes code, up to the end', () => {
    const profiles = [...BUILTIN_PROFILES, ...presetProfiles('en')]
    expect(codeColumns(DEFAULT_WORKFLOW, profiles)).toEqual(['dev', 'review'])
    expect(codeColumns(templateWorkflow('audit'), profiles)).toEqual(['dev', 'review', 'security'])
    expect(codeColumns(templateWorkflow('manual'), profiles)).toEqual([])
  })
})
