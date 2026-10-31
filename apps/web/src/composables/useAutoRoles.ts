import { DEFAULT_SETTINGS, resolveAutoReview, type AgentRole } from '@kanbrigade/shared'
import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { useProjectsStore } from '@/stores/projects'
import { useSettingsStore } from '@/stores/settings'

/** Steps whose agent starts when a ticket enters their column. */
export function useAutoRoles(projectId: MaybeRefOrGetter<string>) {
  const projects = useProjectsStore()
  const settings = useSettingsStore()
  void settings.ensure().catch(() => undefined)

  return computed<AgentRole[]>(() => {
    const project = projects.byId(toValue(projectId))
    if (!project?.autoRun) return []
    const app = settings.settings?.autoReview ?? DEFAULT_SETTINGS.autoReview
    return resolveAutoReview(app, project.autoReview) ? ['spec', 'dev', 'review'] : ['spec', 'dev']
  })
}
