<script setup lang="ts">
import type { Ticket } from '@kanbrigade/shared'

defineProps<{ ticket: Ticket }>()
</script>

<template>
  <RouterLink :to="{ name: 'ticket', params: { id: ticket.id } }" class="card">
    <span class="id">#{{ ticket.id }}</span>
    {{ ticket.title }}
  </RouterLink>
</template>

<style scoped>
.card {
  display: block;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: inherit;
  text-decoration: none;
  cursor: grab;
}

.id {
  margin-right: 6px;
  color: var(--muted);
  font-size: 0.85em;
}
</style>
