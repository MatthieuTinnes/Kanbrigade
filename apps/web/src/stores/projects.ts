import type {
  CreateProjectBody,
  CreateRepositoryBody,
  ProjectSummary,
  UpdateProjectBody,
} from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { api } from '@/api/client'
import { Freshness } from '@/lib/freshness'
import { projectHues } from '@/lib/project-color'
import { useTicketsStore } from './tickets'

const STORAGE_KEY = 'kanbrigade.project'

function readStoredProject(): string | undefined {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? undefined
  } catch {
    return undefined
  }
}

export const useProjectsStore = defineStore('projects', () => {
  const projects = ref<ProjectSummary[]>([])
  const loaded = ref(false)
  /** A list fetched before a `project.updated` event must not bring back the older state. */
  const freshness = new Freshness()
  /** Project shown by default on the board, remembered in this browser. */
  const lastProjectId = ref(readStoredProject())

  watch(lastProjectId, (id) => {
    try {
      if (id) localStorage.setItem(STORAGE_KEY, id)
    } catch {
      // Storage unavailable (private browsing): do without it.
    }
  })

  const defaultProjectId = computed(() => {
    const ids = projects.value.map((p) => p.id)
    return lastProjectId.value && ids.includes(lastProjectId.value) ? lastProjectId.value : ids[0]
  })

  function byId(id: string | undefined) {
    return projects.value.find((p) => p.id === id)
  }

  const hues = computed(() => projectHues(projects.value))

  /** The project's color, one of the chart series (see `projectStyle`). */
  function hue(id: string | undefined): number | undefined {
    return id === undefined ? undefined : hues.value.get(id)
  }

  async function fetchAll() {
    const mark = freshness.mark()
    const list = await api.listProjects()
    projects.value = freshness.merge(projects.value, list, (p) => p.id, mark)
    loaded.value = true
  }

  async function create(body: CreateProjectBody) {
    const project = await api.createProject(body)
    await fetchAll()
    return project
  }

  async function createRepository(body: CreateRepositoryBody) {
    const project = await api.createRepository(body)
    await fetchAll()
    return project
  }

  async function update(id: string, body: UpdateProjectBody) {
    await api.updateProject(id, body)
    await fetchAll()
  }

  function upsert(project: ProjectSummary) {
    freshness.touch(project.id)
    const index = projects.value.findIndex((p) => p.id === project.id)
    if (index === -1) projects.value.push(project)
    else projects.value[index] = project
  }

  async function deleteProject(id: string) {
    await api.deleteProject(id)
    remove(id)
  }

  function remove(id: string) {
    freshness.touch(id)
    projects.value = projects.value.filter((p) => p.id !== id)
    useTicketsStore().forget(id)
  }

  return {
    projects,
    loaded,
    lastProjectId,
    defaultProjectId,
    byId,
    hue,
    fetchAll,
    create,
    createRepository,
    update,
    deleteProject,
    upsert,
    remove,
  }
})
