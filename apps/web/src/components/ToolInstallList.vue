<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'
import type { ToolItem } from '@/lib/tools'
import { useAuthStore } from '@/stores/auth'
import ConfirmDialog from './ConfirmDialog.vue'
import TerminalLoginDialog from './TerminalLoginDialog.vue'

/**
 * Tools installed on demand (harnesses, forge CLIs, dev tools): install and, once installed,
 * login. `manage`: update, the tool's other actions and uninstall (settings). Installing and
 * managing are the administrators'; every user logs their own account in.
 */
const props = defineProps<{
  items: ToolItem[]
  install: (key: string) => Promise<unknown>
  uninstall: (key: string) => Promise<unknown>
  manage?: boolean
}>()

const emit = defineEmits<{ connected: [] }>()

const auth = useAuthStore()
const canManage = computed(() => props.manage && auth.isAdmin)

const login = useTemplateRef<InstanceType<typeof TerminalLoginDialog>>('login')
const confirm = useTemplateRef<InstanceType<typeof ConfirmDialog>>('confirm')
const errors = ref<Record<string, string>>({})
/** Tool whose uninstall waits for the confirmation. */
const toUninstall = ref<ToolItem>()

function askUninstall(tool: ToolItem) {
  if (!tool.confirmUninstall) return action(tool.key, props.uninstall)
  toUninstall.value = tool
  confirm.value?.open()
}

async function action(key: string, run: (key: string) => Promise<unknown>) {
  delete errors.value[key]
  try {
    await run(key)
  } catch (e) {
    errors.value[key] = (e as Error).message
  }
}
</script>

<template>
  <div class="tools">
    <div v-for="tool in items" :key="tool.key" class="tool">
      <span class="avatar" aria-hidden="true">{{ tool.avatar }}</span>
      <div class="tool-text">
        <span class="tool-name">{{ tool.name }}</span>
        <span class="hint">
          {{ tool.details }}
          <template v-if="canManage && tool.updatable">
            · {{ $t('devTools.available', { version: tool.targetVersion }) }}</template
          >
        </span>
        <span v-if="tool.notice" class="warn">{{ tool.notice }}</span>
        <span v-if="tool.error" class="bad">{{ tool.error }}</span>
        <span v-if="errors[tool.key]" class="bad" role="alert">{{ errors[tool.key] }}</span>
        <span v-if="!auth.isAdmin && tool.status === 'absent'" class="hint">{{
          $t('devTools.askAdmin')
        }}</span>
      </div>
      <span class="chip" :class="tool.chip.class">{{ tool.chip.label }}</span>
      <div class="tool-actions">
        <button
          v-if="auth.isAdmin && (tool.status === 'absent' || tool.status === 'error')"
          type="button"
          class="btn btn-sm btn-primary"
          @click="action(tool.key, props.install)"
        >
          {{ $t('devTools.install') }}
        </button>
        <template v-else-if="tool.status === 'ready'">
          <button
            v-if="canManage && tool.updatable"
            type="button"
            class="btn btn-sm"
            @click="action(tool.key, props.install)"
          >
            {{ $t('devTools.update') }}
          </button>
          <button
            v-if="tool.login"
            type="button"
            class="btn btn-sm"
            :class="{ 'btn-primary': tool.login.primary }"
            @click="login?.open(tool.login.dialog)"
          >
            {{ tool.login.label }}
          </button>
          <template v-if="canManage">
            <button
              v-for="extra in tool.actions"
              :key="extra.label"
              type="button"
              class="btn btn-sm"
              :title="extra.hint"
              @click="action(tool.key, extra.run)"
            >
              {{ extra.label }}
            </button>
          </template>
          <button
            v-if="canManage && tool.removable"
            type="button"
            class="btn btn-sm btn-ghost"
            @click="askUninstall(tool)"
          >
            {{ $t('devTools.uninstall') }}
          </button>
        </template>
      </div>
    </div>
    <TerminalLoginDialog ref="login" @connected="emit('connected')" />
    <ConfirmDialog
      ref="confirm"
      :title="toUninstall?.confirmUninstall?.title ?? ''"
      :confirm-label="$t('devTools.uninstall')"
      :action="() => props.uninstall(toUninstall!.key)"
    >
      <p>{{ toUninstall?.confirmUninstall?.body }}</p>
    </ConfirmDialog>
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
.warn {
  font-size: 12px;
  color: var(--warn-text);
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
