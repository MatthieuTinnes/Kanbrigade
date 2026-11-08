import { DEFAULT_WORKFLOW, type Column, type Workflow } from './column.js'

/** Starting points of a project's workflow; the interface translates their names from the id. */
export const WorkflowTemplateId = ['standard', 'fast', 'audit', 'docs', 'manual'] as const
export type WorkflowTemplateId = (typeof WorkflowTemplateId)[number]

const column = (id: string, extra: Partial<Column> = {}): Column => ({
  id,
  title: '',
  autoStart: false,
  chat: false,
  ...extra,
})

const backlog = column('backlog', { chat: true })
const spec = column('spec', { agent: 'spec', autoStart: true })
const ready = column('ready', { chat: true })
const dev = (onSuccess: string) => column('dev', { agent: 'dev', autoStart: true, onSuccess })
const review = column('review', { agent: 'review', autoStart: true, onBlocking: 'dev' })
const done = column('done')

export const WORKFLOW_TEMPLATES: Record<WorkflowTemplateId, Workflow> = {
  standard: DEFAULT_WORKFLOW,
  fast: { columns: [backlog, dev('review'), review, done], entry: 'backlog', done: 'done' },
  audit: {
    columns: [
      backlog,
      spec,
      ready,
      dev('review'),
      review,
      column('security', { agent: 'security-audit', onBlocking: 'dev' }),
      done,
    ],
    entry: 'backlog',
    done: 'done',
  },
  docs: {
    columns: [
      backlog,
      spec,
      ready,
      dev('docs'),
      column('docs', { agent: 'docs', autoStart: true, onSuccess: 'review' }),
      review,
      done,
    ],
    entry: 'backlog',
    done: 'done',
  },
  manual: {
    columns: [backlog, column('in-progress', { chat: true }), column('to-review'), done],
    entry: 'backlog',
    done: 'done',
  },
}

/** Copy of a template's workflow, to edit freely. */
export function templateWorkflow(id: WorkflowTemplateId): Workflow {
  return JSON.parse(JSON.stringify(WORKFLOW_TEMPLATES[id])) as Workflow
}
