import type { Automation } from '@kanbrigade/shared'
import { ref } from 'vue'
import { useAutomationsStore } from '@/stores/automations'

/** The switch of an automation, and why the server refused to turn it. */
export function useAutomationSwitch(automation: () => Automation) {
  const automations = useAutomationsStore()
  const error = ref<string>()

  async function toggle(event: Event) {
    const box = event.target as HTMLInputElement
    const { projectId, id } = automation()
    error.value = undefined
    try {
      await automations.setEnabled(projectId, id, box.checked)
    } catch (e) {
      error.value = (e as Error).message
    }
    // What the server kept, whatever was clicked.
    box.checked = automation().enabled
  }

  return { toggle, error }
}
