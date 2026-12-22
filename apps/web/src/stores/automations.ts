import {
  ATTENTION_EXECUTION_STATES,
  isExecutionOver,
  JOURNAL_LINES,
  type Automation,
  type AutomationExecution,
  type AutomationInput,
  type AutomationSettings,
  type AutomationStatus,
  type JournalEntry,
  type UpdateAutomationSettingsBody,
} from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api, type ExecutionAction } from '@/api/client'
import { Freshness } from '@/lib/freshness'

/** Automations of the projects, their executions and their journal, kept in sync by the events. */
export const useAutomationsStore = defineStore('automations', () => {
  const rules = ref<Record<string, Automation[]>>({})
  /** Executions by project, then by id. */
  const executions = ref<Record<string, Record<string, AutomationExecution>>>({})
  /** Latest first. */
  const journals = ref<Record<string, JournalEntry[]>>({})
  const settings = ref<Record<string, AutomationSettings>>({})
  const status = ref<Record<string, AutomationStatus>>({})
  const freshness = new Freshness()

  function list(projectId: string): AutomationExecution[] {
    return Object.values(executions.value[projectId] ?? {}).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    )
  }

  /** What waits for the user: the merges to approve and the questions of the agents. */
  const waiting = (projectId: string) =>
    list(projectId).filter((e) => ATTENTION_EXECUTION_STATES.includes(e.state))

  /** In the queue or at work. */
  const active = (projectId: string) =>
    list(projectId).filter(
      (e) => !isExecutionOver(e.state) && !ATTENTION_EXECUTION_STATES.includes(e.state),
    )

  /** Main switch off, as far as known: the server refuses the launches and the merges. */
  const isOff = (projectId: string) => settings.value[projectId]?.enabled === false

  const find = (projectId: string, id: string) => rules.value[projectId]?.find((a) => a.id === id)

  async function loadExecutions(projectId: string) {
    const mark = freshness.mark()
    const fetched = await api.executions(projectId)
    const key = (execution: AutomationExecution) => execution.id
    const merged = freshness.merge(list(projectId), fetched, key, mark)
    executions.value[projectId] = Object.fromEntries(merged.map((e) => [e.id, e]))
  }

  async function loadRules(projectId: string) {
    const mark = freshness.mark()
    const fetched = await api.automations(projectId)
    const current = rules.value[projectId] ?? []
    rules.value[projectId] = freshness.merge(current, fetched, (a) => a.id, mark)
  }

  async function loadJournal(projectId: string) {
    const fetched = await api.automationJournal(projectId)
    const known = new Set(fetched.map((e) => e.id))
    const newer = (journals.value[projectId] ?? []).filter(
      (e) => !known.has(e.id) && e.id > (fetched[0]?.id ?? 0),
    )
    journals.value[projectId] = [...newer, ...fetched]
  }

  async function loadSettings(projectId: string) {
    settings.value[projectId] = await api.automationSettings(projectId)
  }

  async function loadStatus(projectId: string) {
    status.value[projectId] = await api.automationStatus(projectId)
  }

  /** Reads the triggers now, without waiting for the next time. */
  async function poll(projectId: string) {
    status.value[projectId] = await api.pollAutomations(projectId)
  }

  /** Everything the project's page shows. */
  async function load(projectId: string) {
    await Promise.all([
      loadRules(projectId),
      loadExecutions(projectId),
      loadJournal(projectId),
      loadSettings(projectId),
    ])
  }

  function upsert(automation: Automation) {
    freshness.touch(automation.id)
    const current = rules.value[automation.projectId] ?? []
    const known = current.some((a) => a.id === automation.id)
    rules.value[automation.projectId] = known
      ? current.map((a) => (a.id === automation.id ? automation : a))
      : [...current, automation]
  }

  function remove(projectId: string, id: string) {
    freshness.touch(id)
    rules.value[projectId] = (rules.value[projectId] ?? []).filter((a) => a.id !== id)
    // Its lines stay, but cannot be launched anymore.
    journals.value[projectId] = (journals.value[projectId] ?? []).map((e) =>
      e.automationId === id ? { ...e, launchable: false } : e,
    )
  }

  function upsertExecution(execution: AutomationExecution) {
    const { id, projectId, state, reason } = execution
    freshness.touch(id)
    executions.value[projectId] = { ...executions.value[projectId], [id]: execution }
    journals.value[projectId] = (journals.value[projectId] ?? []).map((e) =>
      e.execution?.id === id ? { ...e, execution: { id, state, reason } } : e,
    )
  }

  function upsertEntry(entry: JournalEntry) {
    const current = journals.value[entry.projectId]
    // Not loaded: the page reads the whole journal.
    if (!current) return
    journals.value[entry.projectId] = current.some((e) => e.id === entry.id)
      ? current.map((e) => (e.id === entry.id ? entry : e))
      : [entry, ...current].slice(0, JOURNAL_LINES)
  }

  async function save(projectId: string, id: string | undefined, input: AutomationInput) {
    const saved = id
      ? await api.updateAutomation(projectId, id, input)
      : await api.createAutomation(projectId, input)
    upsert(saved)
    return saved
  }

  async function setEnabled(projectId: string, id: string, enabled: boolean) {
    upsert(await api.enableAutomation(projectId, id, enabled))
  }

  async function deleteRule(projectId: string, id: string) {
    await api.deleteAutomation(projectId, id)
    remove(projectId, id)
  }

  async function updateSettings(projectId: string, body: UpdateAutomationSettingsBody) {
    settings.value[projectId] = await api.updateAutomationSettings(projectId, body)
    // The next dates depend on the main switch.
    await loadRules(projectId)
  }

  async function act(execution: AutomationExecution, action: ExecutionAction) {
    const { projectId, id } = execution
    const result = await api.executionAction(projectId, id, action)
    upsertExecution(result)
    return result
  }

  async function launch(projectId: string, id: string, key?: string) {
    const execution = await api.launchAutomation(projectId, id, key)
    upsertExecution(execution)
    return execution
  }

  async function launchEntry(entry: JournalEntry) {
    const execution = await api.launchJournalEntry(entry.projectId, entry.id)
    upsertExecution(execution)
    return execution
  }

  function forget(projectId: string) {
    for (const state of [rules, executions, journals, settings, status]) {
      delete state.value[projectId]
    }
  }

  return {
    rules,
    executions,
    journals,
    settings,
    status,
    list,
    waiting,
    active,
    isOff,
    find,
    load,
    loadExecutions,
    loadRules,
    loadSettings,
    loadStatus,
    poll,
    upsert,
    remove,
    upsertExecution,
    upsertEntry,
    save,
    setEnabled,
    deleteRule,
    updateSettings,
    act,
    launch,
    launchEntry,
    forget,
  }
})
