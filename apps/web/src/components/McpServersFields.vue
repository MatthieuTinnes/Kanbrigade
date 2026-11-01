<script setup lang="ts">
import { emptyMcpServer, McpTransport, type McpServerConfig } from '@kanbrigade/shared'
import McpKeyValueFields from '@/components/McpKeyValueFields.vue'

/**
 * Catalog of the external MCP servers. The name of a saved server is locked: the projects
 * enable it by name, and its masked secrets are kept by name.
 */
const props = defineProps<{ savedNames: string[] }>()
const servers = defineModel<McpServerConfig[]>({ required: true })

function add() {
  servers.value = [...servers.value, emptyMcpServer()]
}

function remove(index: number) {
  servers.value = servers.value.filter((_, i) => i !== index)
}

const saved = (server: McpServerConfig) => props.savedNames.includes(server.name)

/** One argument per line. */
const lines = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
</script>

<template>
  <div class="servers">
    <p v-if="!servers.length" class="hint">{{ $t('mcpServers.empty') }}</p>
    <div v-for="(server, index) in servers" :key="index" class="server">
      <div class="grid">
        <div class="field">
          <label :for="`mcp-${index}-name`">{{ $t('mcpServers.name') }}</label>
          <input
            :id="`mcp-${index}-name`"
            v-model.trim="server.name"
            class="input mono"
            type="text"
            autocomplete="off"
            pattern="[A-Za-z0-9_\-]{1,64}"
            :readonly="saved(server)"
            :title="saved(server) ? $t('mcpServers.nameLocked') : $t('mcpServers.nameHint')"
            placeholder="jira"
            required
          />
        </div>
        <div class="field">
          <label :for="`mcp-${index}-transport`">{{ $t('mcpServers.transport') }}</label>
          <select :id="`mcp-${index}-transport`" v-model="server.transport" class="input">
            <option v-for="transport in McpTransport.options" :key="transport" :value="transport">
              {{ $t(`mcpServers.transports.${transport}`) }}
            </option>
          </select>
        </div>
        <div class="field">
          <label :for="`mcp-${index}-description`">{{ $t('mcpServers.description') }}</label>
          <input
            :id="`mcp-${index}-description`"
            v-model="server.description"
            class="input"
            type="text"
            :placeholder="$t('mcpServers.optional')"
          />
        </div>
      </div>

      <template v-if="server.transport === 'stdio'">
        <div class="field">
          <label :for="`mcp-${index}-command`">{{ $t('mcpServers.command') }}</label>
          <input
            :id="`mcp-${index}-command`"
            v-model.trim="server.command"
            class="input mono"
            type="text"
            autocomplete="off"
            placeholder="npx"
            required
          />
        </div>
        <div class="field">
          <label :for="`mcp-${index}-args`">{{ $t('mcpServers.args') }}</label>
          <textarea
            :id="`mcp-${index}-args`"
            class="input mono"
            rows="3"
            :value="server.args.join('\n')"
            placeholder="-y&#10;@playwright/mcp@latest"
            @change="server.args = lines(($event.target as HTMLTextAreaElement).value)"
          ></textarea>
          <span class="hint">{{ $t('mcpServers.argsHint') }}</span>
        </div>
        <McpKeyValueFields
          v-model="server.env"
          :id-prefix="`mcp-${index}-env`"
          :legend="$t('mcpServers.env')"
          name-placeholder="API_KEY"
        />
      </template>
      <template v-else>
        <div class="field">
          <label :for="`mcp-${index}-url`">{{ $t('mcpServers.url') }}</label>
          <input
            :id="`mcp-${index}-url`"
            v-model.trim="server.url"
            class="input mono"
            type="url"
            placeholder="https://mcp.example.com/mcp"
            required
          />
        </div>
        <McpKeyValueFields
          v-model="server.headers"
          :id-prefix="`mcp-${index}-headers`"
          :legend="$t('mcpServers.headers')"
          name-placeholder="Authorization"
        />
      </template>

      <label class="check">
        <input v-model="server.trustedReadOnly" type="checkbox" />
        {{ $t('mcpServers.trusted') }}
      </label>
      <p class="hint">{{ $t('mcpServers.trustedHint') }}</p>
      <button type="button" class="btn btn-ghost btn-sm remove" @click="remove(index)">
        {{ $t('mcpServers.remove') }}
      </button>
    </div>
    <button type="button" class="btn btn-sm add" @click="add">{{ $t('mcpServers.add') }}</button>
  </div>
</template>

<style scoped>
.servers {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.server {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: 10px;
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 12px;
}
.hint {
  margin: 0;
  font-size: 13px;
  color: var(--subtle);
}
.add,
.remove {
  align-self: flex-start;
}
textarea {
  font-size: 12px;
}
</style>
