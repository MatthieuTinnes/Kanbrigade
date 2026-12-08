import type { GitSkillsBody, ImportGitSkillsBody, Skill } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'
import { Freshness } from '@/lib/freshness'

const skillKey = (skill: Skill) => skill.name

/** Library of agent skills, kept in sync by the `skill.*` events. */
export const useSkillsStore = defineStore('skills', () => {
  const skills = ref<Record<string, Skill>>({})
  const loaded = ref(false)
  /** A response computed before a `skill.*` event must not bring back the older state. */
  const freshness = new Freshness()

  const list = computed(() =>
    Object.values(skills.value).sort((a, b) => a.name.localeCompare(b.name)),
  )

  async function load() {
    const mark = freshness.mark()
    const all = await api.listSkills()
    const merged = freshness.merge(Object.values(skills.value), all, skillKey, mark)
    skills.value = Object.fromEntries(merged.map((skill) => [skill.name, skill]))
    loaded.value = true
  }

  function upsert(skill: Skill) {
    freshness.touch(skill.name)
    set(skill)
  }

  function set(skill: Skill) {
    skills.value[skill.name] = skill
  }

  function remove(name: string) {
    freshness.touch(name)
    delete skills.value[name]
  }

  async function create(content: string) {
    await freshness.request(() => api.createSkill(content), skillKey, set)
  }

  async function edit(name: string, content: string) {
    await freshness.request(() => api.editSkill(name, content), skillKey, set)
  }

  async function update(name: string) {
    await freshness.request(() => api.updateSkill(name), skillKey, set)
  }

  /** Applies the skills a request returned, but those an event changed since `mark`. */
  function setAll(list: Skill[], mark: number) {
    for (const skill of list) if (freshness.accept(skill.name, mark)) set(skill)
  }

  async function destroy(name: string) {
    await api.deleteSkill(name)
    remove(name)
  }

  async function importGit(body: ImportGitSkillsBody) {
    const mark = freshness.mark()
    setAll(await api.importGitSkills(body), mark)
  }

  async function importZip(file: File) {
    const mark = freshness.mark()
    const imported = await api.importZipSkills(file)
    setAll(imported, mark)
    return imported
  }

  const scanGit = (body: GitSkillsBody) => api.scanGitSkills(body)

  return {
    skills,
    loaded,
    list,
    load,
    upsert,
    remove,
    create,
    edit,
    update,
    destroy,
    importGit,
    importZip,
    scanGit,
  }
})
