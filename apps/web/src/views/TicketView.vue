<script setup lang="ts">
import type { Ticket } from '@kanbrigade/shared'
import { ref, watchEffect } from 'vue'
import { api } from '@/api/client'

const props = defineProps<{ id: number }>()
const ticket = ref<Ticket>()
const error = ref<string>()

watchEffect(async () => {
  try {
    ticket.value = await api.getTicket(props.id)
  } catch (e) {
    error.value = (e as Error).message
  }
})
</script>

<template>
  <p v-if="error">{{ error }}</p>
  <article v-else-if="ticket">
    <h1>#{{ ticket.id }} {{ ticket.title }}</h1>
    <p class="meta">{{ ticket.status }} · {{ ticket.branch ?? 'pas de branche' }}</p>
    <!-- TODO : éditeur markdown (md-editor-v3 ou Milkdown) -->
    <pre>{{ ticket.body }}</pre>
  </article>
</template>

<style scoped>
.meta {
  color: var(--muted);
}

pre {
  white-space: pre-wrap;
}
</style>
