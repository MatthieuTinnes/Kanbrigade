<script setup lang="ts">
import { useServerEvents } from './composables/useServerEvents'

const { connected } = useServerEvents()
</script>

<template>
  <header class="topbar">
    <RouterLink to="/" class="brand">Kanbrigade</RouterLink>
    <span class="status" :class="{ online: connected }">
      {{ connected ? 'connecté' : 'hors ligne' }}
    </span>
  </header>
  <main>
    <RouterView />
  </main>
</template>
