import type { GitSkillsBody, ImportGitSkillsBody, Skill } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'

/** Library of agent skills, kept in sync by the `skill.*` events. */
export const useSkillsStore = defineStore('skills', () => {
  const skills = ref<Record<string, Skill>>({})
  const loaded = ref(false)

  const list = computed(() =>
    Object.values(skills.value).sort((a, b) => a.name.localeCompare(b.name)),
  )

  async function load() {
    const all = await api.listSkills()
    skills.value = Object.fromEntries(all.map((skill) => [skill.name, skill]))
    loaded.value = true
  }

  function upsert(skill: Skill) {
    skills.value[skill.name] = skill
  }

  function remove(name: string) {
    delete skills.value[name]
  }

  async function create(content: string) {
    upsert(await api.createSkill(content))
  }

  async function edit(name: string, content: string) {
    upsert(await api.editSkill(name, content))
  }

  async function update(name: string) {
    upsert(await api.updateSkill(name))
  }

  async function destroy(name: string) {
    await api.deleteSkill(name)
    remove(name)
  }

  async function importGit(body: ImportGitSkillsBody) {
    for (const skill of await api.importGitSkills(body)) upsert(skill)
  }

  async function importZip(file: File) {
    const imported = await api.importZipSkills(file)
    for (const skill of imported) upsert(skill)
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
