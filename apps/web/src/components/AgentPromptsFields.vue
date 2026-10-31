<script setup lang="ts">
import { AgentRole, type AgentPrompts } from '@kanbrigade/shared'
import { roleLabel } from '@/lib/labels'

/** Role block of each agent's system prompt; an empty field falls back to `placeholders`. */
const props = defineProps<{ idPrefix: string; placeholders: AgentPrompts }>()
const prompts = defineModel<AgentPrompts>({ required: true })

function set(role: AgentRole, value: string) {
  prompts.value = { ...prompts.value, [role]: value }
}

const id = (role: AgentRole) => `${props.idPrefix}-prompt-${role}`
</script>

<template>
  <div class="prompt-fields">
    <div v-for="role in AgentRole.options" :key="role" class="field">
      <div class="prompt-head">
        <label :for="id(role)">{{ $t('agentPrompts.label', { role: roleLabel(role) }) }}</label>
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          :disabled="!prompts[role]"
          @click="set(role, '')"
        >
          {{ $t('agentPrompts.reset') }}
        </button>
      </div>
      <textarea
        :id="id(role)"
        class="input mono"
        rows="7"
        :value="prompts[role]"
        :placeholder="placeholders[role]"
        @input="set(role, ($event.target as HTMLTextAreaElement).value)"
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
