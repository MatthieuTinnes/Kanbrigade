import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import type { FormContext } from '@/lib/automations'
import { profileLabel } from '@/lib/labels'
import { useAutomationsStore } from '@/stores/automations'
import { useProjectsStore } from '@/stores/projects'
import { useSettingsStore } from '@/stores/settings'

/** What an automation is checked against and described with; undefined until everything is read. */
export function useAutomationContext(projectId: MaybeRefOrGetter<string>) {
  const projects = useProjectsStore()
  const settings = useSettingsStore()
  const automations = useAutomationsStore()
  if (!settings.settings) void settings.load().catch(() => undefined)

  return computed<FormContext | undefined>(() => {
    const id = toValue(projectId)
    const project = projects.byId(id)
    const status = automations.status[id]
    if (!project || !settings.settings || !status) return undefined
    return {
      workflow: project.workflow,
      // Under the names people read: the form and the sentences show them.
      profiles: settings.settings.agentProfiles.map((p) => ({ ...p, name: profileLabel(p) })),
      forge: status.forge,
      autoRun: project.autoRun,
    }
  })
}
