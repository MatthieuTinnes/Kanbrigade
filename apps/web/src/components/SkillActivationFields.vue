<script setup lang="ts">
import { type Skill, type SkillActivations, type SkillRole } from '@kanbrigade/shared'
import { t } from '@/i18n'
import { roleLabel } from '@/lib/labels'

/**
 * Roles of the project that get each skill of the library: the profiles of its workflow and the
 * chat agent (`roles`). Off by default.
 */
defineProps<{ idPrefix: string; library: Skill[]; roles: SkillRole[] }>()
const activations = defineModel<SkillActivations>({ required: true })

const label = (role: SkillRole) => (role === 'chat' ? t('mcpServers.chat') : roleLabel(role))

const enabled = (skill: string, role: SkillRole) =>
  activations.value[skill]?.includes(role) ?? false

/** Roles out of the list (a profile the workflow dropped) keep their activation. */
function toggle(skill: string, role: SkillRole, on: boolean) {
  const others = (activations.value[skill] ?? []).filter((r) => r !== role)
  const roles = on ? [...others, role] : others
  const next = { ...activations.value }
  if (roles.length) next[skill] = roles
  else delete next[skill]
  activations.value = next
}
</script>

<template>
  <div class="activations">
    <i18n-t v-if="!library.length" keypath="skills.noLibrary" tag="p" class="hint" scope="global">
      <template #settings>
        <RouterLink :to="{ name: 'settings', hash: '#skills' }">{{
          $t('skills.settingsLink')
        }}</RouterLink>
      </template>
    </i18n-t>
    <fieldset v-for="skill in library" :key="skill.name" class="skill">
      <legend>
        <span class="mono">{{ skill.name }}</span>
        <span v-if="skill.description" class="hint"> · {{ skill.description }}</span>
      </legend>
      <label v-for="role in roles" :key="role" class="check">
        <input
          :id="`${idPrefix}-skill-${skill.name}-${role}`"
          type="checkbox"
          :checked="enabled(skill.name, role)"
          @change="toggle(skill.name, role, ($event.target as HTMLInputElement).checked)"
        />
        {{ label(role) }}
      </label>
    </fieldset>
  </div>
</template>

<style scoped>
.activations {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.skill {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
}
.hint {
  margin: 0;
  font-size: 13px;
  color: var(--subtle);
}
</style>
