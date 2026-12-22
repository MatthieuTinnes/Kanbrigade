<script setup lang="ts">
import { CHAT_ROLE, type ChatEvent } from '@kanbrigade/shared'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { RouteLocationRaw } from 'vue-router'
import AppIcon from './AppIcon.vue'
import { columnLabel, roleLabel } from '@/lib/labels'
import { useChatStore } from '@/stores/chat'
import { useProjectsStore } from '@/stores/projects'

/** A setting the chat agent changed: one line of the change card, with « Annuler ». */
const props = defineProps<{ event: ChatEvent; projectId: string }>()

const { t } = useI18n()
const chat = useChatStore()
const projects = useProjectsStore()
const undoing = ref(false)
const error = ref<string>()

const action = computed(() => props.event.settings!)

const TYPE_CHIPS = { created: 'chip-ok', updated: 'chip-info', deleted: 'chip-danger' } as const

/** Project of a project's setting, when it is not the conversation's. */
const otherProject = computed(() => {
  const a = action.value
  if (!('projectId' in a) || a.projectId === props.projectId) return undefined
  return projects.byId(a.projectId)?.name ?? a.projectId
})

const name = computed(() => {
  const a = action.value
  if (a.target === 'agentProfile') return (a.after ?? a.before)?.name ?? a.name
  if (a.target === 'workflow') return projects.byId(a.projectId)?.name ?? a.name
  return a.name
})

const role = (id: string) => (id === CHAT_ROLE ? t('chatSettings.chatRole') : roleLabel(id))
const roles = (ids: string[]) => ids.map(role).join(', ') || t('chatSettings.noRole')

/** What changed, in a few words: the roles, the columns of the new workflow… */
const detail = computed(() => {
  const a = action.value
  if (a.target === 'projectMcpServers' || a.target === 'projectSkills') {
    return { before: roles(a.before), after: roles(a.after) }
  }
  if (a.target === 'workflow') {
    const columns = a.after.workflow.columns.map((c) => columnLabel(c, c.id)).join(' · ')
    return {
      after: a.moves.length ? `${columns} — ${t('chatSettings.moved', a.moves.length)}` : columns,
    }
  }
  // The user reads what the agent wrote, then switches it on.
  if (a.target === 'automation' && a.after) return { after: t('chatSettings.automationOff') }
  return undefined
})

/** The page where the setting lives. */
const link = computed<RouteLocationRaw>(() => {
  const a = action.value
  if (a.target === 'automation') {
    const gone = a.type === (a.undone ? 'created' : 'deleted')
    return gone
      ? { name: 'automations', params: { projectId: a.projectId } }
      : { name: 'automation', params: { projectId: a.projectId, automationId: a.id } }
  }
  const hashes = {
    mcpServer: '#mcp',
    skill: '#skills',
    agentProfile: '#agents',
    projectMcpServers: '#mcp',
    projectSkills: '#skills',
    workflow: '#workflow',
  } as const
  if ('projectId' in a) {
    return { name: 'project-settings', params: { projectId: a.projectId }, hash: hashes[a.target] }
  }
  return { name: 'settings', hash: hashes[a.target] }
})

async function undo() {
  undoing.value = true
  error.value = undefined
  try {
    await chat.undo(props.event.conversationId, props.event.id)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    undoing.value = false
  }
}
</script>

<template>
  <div class="change" :class="{ undone: action.undone }">
    <div class="line">
      <span class="chip" :class="TYPE_CHIPS[action.type]">
        {{ $t(`chatSettings.types.${action.type}`) }}
      </span>
      <span class="chip chip-outline">{{ $t(`chatSettings.targets.${action.target}`) }}</span>
      <span v-if="otherProject" class="chip chip-outline">{{ otherProject }}</span>
      <RouterLink :to="link" class="title">{{ name }}</RouterLink>

      <span v-if="detail" class="detail">
        <template v-if="detail.before !== undefined">
          {{ detail.before }}
          <AppIcon name="arrow-right" :size="13" :stroke-width="2" />
        </template>
        {{ detail.after }}
      </span>

      <span v-if="action.undone" class="chip chip-outline">{{ $t('chatTicket.undone') }}</span>
      <button
        v-else
        type="button"
        class="ghost"
        :disabled="undoing"
        :aria-label="$t('chatSettings.undoLabel', { name })"
        @click="undo"
      >
        <AppIcon name="undo" :size="15" />
        {{ $t('chatTicket.undo') }}
      </button>
    </div>
    <p v-if="error" class="error-text" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.change {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 8px 6px 14px;
  border-top: 1px solid var(--border-soft);
}
.line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  min-height: 32px;
  min-width: 0;
}
.title {
  flex: 1 1 120px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
  color: var(--text);
  text-decoration: none;
}
.title:hover {
  color: var(--accent-strong);
  text-decoration: underline;
}
.undone .title {
  text-decoration: line-through;
  color: var(--muted);
}
.detail {
  flex: 0 1 auto;
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 12px;
  color: var(--muted);
}
.ghost {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font-size: 13px;
}
.ghost:hover:not(:disabled) {
  background: var(--surface-subtle);
  color: var(--text);
}
.error-text {
  margin: 0;
  font-size: 13px;
}
</style>
