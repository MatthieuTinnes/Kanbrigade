<script setup lang="ts">
import { DEFAULT_COLUMNS, type ColumnId, type Ticket } from '@kanbrigade/shared'
import { ref, watchEffect } from 'vue'
import { VueDraggable, type SortableEvent } from 'vue-draggable-plus'
import TicketCard from '@/components/TicketCard.vue'
import { useTicketsStore } from '@/stores/tickets'

const store = useTicketsStore()
const newTitle = ref('')

// Copies locales manipulées par le drag & drop, resynchronisées depuis le store.
const columns = ref({} as Record<ColumnId, Ticket[]>)
watchEffect(() => {
  columns.value = Object.fromEntries(
    DEFAULT_COLUMNS.map((c) => [c.id, [...(store.byColumn.get(c.id) ?? [])]]),
  ) as Record<ColumnId, Ticket[]>
})

function onDrop(status: ColumnId, event: SortableEvent) {
  const ticket = columns.value[status][event.newIndex ?? 0]
  if (ticket) void store.move(ticket.id, status, event.newIndex ?? 0)
}

async function addTicket() {
  const title = newTitle.value.trim()
  if (!title) return
  await store.create(title)
  newTitle.value = ''
}
</script>

<template>
  <form class="new-ticket" @submit.prevent="addTicket">
    <input v-model="newTitle" placeholder="Nouveau ticket…" />
    <button type="submit">Ajouter</button>
  </form>

  <div class="board">
    <section v-for="column in DEFAULT_COLUMNS" :key="column.id" class="column">
      <h2>{{ column.title }}</h2>
      <VueDraggable
        v-model="columns[column.id]"
        group="tickets"
        class="cards"
        :animation="150"
        @add="onDrop(column.id, $event)"
        @update="onDrop(column.id, $event)"
      >
        <TicketCard v-for="ticket in columns[column.id]" :key="ticket.id" :ticket="ticket" />
      </VueDraggable>
    </section>
  </div>
</template>

<style scoped>
.new-ticket {
  display: flex;
  gap: 8px;
  margin-bottom: 16px;
}

.new-ticket input {
  flex: 1;
  max-width: 360px;
  padding: 8px;
}

.board {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(240px, 1fr);
  gap: 12px;
  overflow-x: auto;
}

.column {
  padding: 12px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--border) 40%, transparent);
}

.column h2 {
  margin: 0 0 12px;
  font-size: 0.95rem;
}

.cards {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 40px;
}
</style>
