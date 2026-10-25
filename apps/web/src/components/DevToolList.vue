<script setup lang="ts">
import { DEV_TOOLS, type DevTool, type DevToolId } from '@kanbrigade/shared'
import { onMounted, ref } from 'vue'
import { HARNESS_STATUS_CHIPS, HARNESS_STATUS_LABELS } from '@/lib/labels'
import { useDevToolsStore } from '@/stores/devTools'

/** Outils de développement (mise) : installation, mise à jour et désinstallation. */
const store = useDevToolsStore()
const errors = ref<Partial<Record<DevToolId, string>>>({})

onMounted(() => void store.load())

async function action(id: DevToolId, run: () => Promise<unknown>) {
  delete errors.value[id]
  try {
    await run()
  } catch (e) {
    errors.value[id] = (e as Error).message
  }
}

function details(tool: DevTool): string {
  const { command, description } = DEV_TOOLS[tool.id]
  if (tool.status !== 'ready') return `${command} v${tool.targetVersion} · ${description}`
  const origin = tool.system ? ' (déjà présent sur le serveur)' : ''
  return `${command} v${tool.version ?? '?'}${origin} · ${description}`
}

function updatable(tool: DevTool): boolean {
  return tool.status === 'ready' && !tool.system && tool.version !== tool.targetVersion
}
</script>

<template>
  <div class="tools">
    <div v-for="tool in store.list" :key="tool.id" class="tool">
      <span class="avatar" aria-hidden="true">{{ DEV_TOOLS[tool.id].command.slice(0, 2) }}</span>
      <div class="tool-text">
        <span class="tool-name">{{ DEV_TOOLS[tool.id].name }}</span>
        <span class="hint">
          {{ details(tool) }}
          <template v-if="updatable(tool)"> · v{{ tool.targetVersion }} disponible</template>
        </span>
        <span v-if="tool.status === 'error'" class="bad">{{ tool.error }}</span>
        <span v-if="errors[tool.id]" class="bad" role="alert">{{ errors[tool.id] }}</span>
      </div>
      <span class="chip" :class="HARNESS_STATUS_CHIPS[tool.status]">
        {{ HARNESS_STATUS_LABELS[tool.status] }}
      </span>
      <div class="tool-actions">
        <button
          v-if="tool.status === 'absent' || tool.status === 'error'"
          type="button"
          class="btn btn-sm btn-primary"
          @click="action(tool.id, () => store.install(tool.id))"
        >
          Installer
        </button>
        <template v-else-if="tool.status === 'ready' && !tool.system">
          <button
            v-if="updatable(tool)"
            type="button"
            class="btn btn-sm"
            @click="action(tool.id, () => store.install(tool.id))"
          >
            Mettre à jour
          </button>
          <button
            type="button"
            class="btn btn-sm btn-ghost"
            @click="action(tool.id, () => store.uninstall(tool.id))"
          >
            Désinstaller
          </button>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tools {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.tool {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: 10px;
}
.tool-text {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.tool-name {
  font-weight: 600;
}
.tool-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.avatar {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: var(--chip);
  font-weight: 700;
}
.hint {
  margin: 0;
  font-size: 13px;
  color: var(--subtle);
}
.bad {
  font-size: 12px;
  color: var(--danger);
}
@media (max-width: 560px) {
  .tool {
    flex-wrap: wrap;
  }
  .tool-text {
    flex-basis: calc(100% - 44px);
  }
}
</style>
