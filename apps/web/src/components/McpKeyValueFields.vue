<script setup lang="ts">
import type { McpKeyValue } from '@kanbrigade/shared'

/** Headers of a webhook, or headers or variables of an MCP server: the values are secrets. */
defineProps<{ idPrefix: string; legend: string; namePlaceholder: string }>()
const entries = defineModel<McpKeyValue[]>({ required: true })

function add() {
  entries.value = [...entries.value, { name: '', value: '' }]
}

function remove(index: number) {
  entries.value = entries.value.filter((_, i) => i !== index)
}
</script>

<template>
  <fieldset class="key-values">
    <legend>{{ legend }}</legend>
    <div v-for="(entry, index) in entries" :key="index" class="row">
      <input
        v-model.trim="entry.name"
        class="input mono"
        type="text"
        autocomplete="off"
        :aria-label="$t('mcpServers.keyName')"
        :placeholder="namePlaceholder"
        required
      />
      <input
        v-model="entry.value"
        class="input mono"
        type="password"
        autocomplete="off"
        :aria-label="$t('mcpServers.keyValue')"
        :placeholder="$t('mcpServers.keyValue')"
      />
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        :aria-label="$t('mcpServers.removeEntry', { name: entry.name })"
        @click="remove(index)"
      >
        ×
      </button>
    </div>
    <button :id="`${idPrefix}-add`" type="button" class="btn btn-sm add" @click="add">
      {{ $t('mcpServers.addEntry') }}
    </button>
  </fieldset>
</template>

<style scoped>
.key-values {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
  gap: 8px;
}
.add {
  align-self: flex-start;
}
</style>
