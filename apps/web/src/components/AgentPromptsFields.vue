<script setup lang="ts">
import { defaultRolePrompt, type AgentPrompts, type AgentRole } from '@kanbrigade/shared'
import { reactive } from 'vue'
import { currentLocale } from '@/i18n'
import { profileOf, roleLabel } from '@/lib/labels'

/**
 * Role block of the system prompt of each profile in a project. The field starts with the
 * profile's prompt, editable; left as is (or emptied), nothing is stored and the project keeps
 * following the profile.
 */
const props = defineProps<{ idPrefix: string; roles: AgentRole[] }>()
const prompts = defineModel<AgentPrompts>({ required: true })

/** What is being typed, so that emptying the field does not bring the profile's text back. */
const drafts = reactive<Record<string, string>>({})

/** The profile's prompt, else the built-in default in the interface's language. */
const inherited = (role: AgentRole) =>
  profileOf(role)?.prompt.trim() || defaultRolePrompt(role, currentLocale())

const shown = (role: AgentRole) => drafts[role] ?? (prompts.value[role] || inherited(role))

function set(role: AgentRole, value: string) {
  const next = { ...prompts.value }
  const own = value.trim() && value.trim() !== inherited(role).trim()
  if (own) next[role] = value
  else delete next[role]
  prompts.value = next
}

function input(role: AgentRole, value: string) {
  drafts[role] = value
  set(role, value)
}

function reset(role: AgentRole) {
  delete drafts[role]
  set(role, '')
}

const id = (role: AgentRole) => `${props.idPrefix}-prompt-${role}`
</script>

<template>
  <div class="prompt-fields">
    <div v-for="role in roles" :key="role" class="field">
      <div class="prompt-head">
        <label :for="id(role)">{{ $t('agentPrompts.label', { role: roleLabel(role) }) }}</label>
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          :disabled="!prompts[role]"
          @click="reset(role)"
        >
          {{ $t('agentPrompts.reset') }}
        </button>
      </div>
      <textarea
        :id="id(role)"
        class="input mono"
        rows="7"
        :value="shown(role)"
        @input="input(role, ($event.target as HTMLTextAreaElement).value)"
        @blur="delete drafts[role]"
      ></textarea>
    </div>
  </div>
</template>

<style scoped>
.prompt-fields {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.prompt-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
textarea {
  font-size: 12px;
  line-height: 1.5;
}
</style>
