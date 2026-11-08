import { DEFAULT_WORKFLOW, type Column, type Workflow } from '@kanbrigade/shared'
import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { useProjectsStore } from '@/stores/projects'

/** Workflow of a project: its columns and the agent each one launches. */
export function useWorkflow(projectId: MaybeRefOrGetter<string>) {
  const projects = useProjectsStore()
  return computed<Workflow>(() => projects.byId(toValue(projectId))?.workflow ?? DEFAULT_WORKFLOW)
}

/** Columns whose agent starts by itself when a ticket enters them, in this project. */
export function useAutoColumns(projectId: MaybeRefOrGetter<string>) {
  const projects = useProjectsStore()
  return computed<Column[]>(() => {
    const project = projects.byId(toValue(projectId))
    if (!project?.autoRun) return []
    return project.workflow.columns.filter((c) => c.agent && c.autoStart)
  })
}
