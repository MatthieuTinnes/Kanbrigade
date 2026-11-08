<script setup lang="ts">
import { type McpActivations, type McpRole, type McpServerConfig } from '@kanbrigade/shared'
import { t } from '@/i18n'
import { roleLabel } from '@/lib/labels'

/**
 * Roles of the project that get each server of the MCP catalog: the profiles of its workflow
 * and the chat agent (`roles`). Off by default.
 */
defineProps<{ idPrefix: string; catalog: McpServerConfig[]; roles: McpRole[] }>()
const activations = defineModel<McpActivations>({ required: true })

const label = (role: McpRole) => (role === 'chat' ? t('mcpServers.chat') : roleLabel(role))

const enabled = (server: string, role: McpRole) =>
  activations.value[server]?.includes(role) ?? false

/** Roles out of the list (a profile the workflow dropped) keep their activation. */
function toggle(server: string, role: McpRole, on: boolean) {
  const others = (activations.value[server] ?? []).filter((r) => r !== role)
  const roles = on ? [...others, role] : others
  const next = { ...activations.value }
  if (roles.length) next[server] = roles
  else delete next[server]
  activations.value = next
}
</script>

<template>
  <div class="activations">
    <i18n-t
      v-if="!catalog.length"
      keypath="mcpServers.noCatalog"
      tag="p"
      class="hint"
      scope="global"
    >
      <template #settings>
        <RouterLink :to="{ name: 'settings', hash: '#mcp' }">{{
          $t('mcpServers.settingsLink')
        }}</RouterLink>
      </template>
    </i18n-t>
    <fieldset v-for="server in catalog" :key="server.name" class="server">
      <legend>
        <span class="mono">{{ server.name }}</span>
        <span class="hint">
          · {{ $t(`mcpServers.transports.${server.transport}`) }}
          <template v-if="server.description"> · {{ server.description }}</template>
          <template v-if="server.trustedReadOnly"> · {{ $t('mcpServers.trustedShort') }}</template>
        </span>
      </legend>
      <label v-for="role in roles" :key="role" class="check">
        <input
          :id="`${idPrefix}-mcp-${server.name}-${role}`"
          type="checkbox"
          :checked="enabled(server.name, role)"
          @change="toggle(server.name, role, ($event.target as HTMLInputElement).checked)"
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
.server {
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
