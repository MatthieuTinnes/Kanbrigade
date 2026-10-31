<script setup lang="ts">
import { FORGE_CLIS, type ForgeCli, type ForgeKind } from '@kanbrigade/shared'
import { onMounted, ref, useTemplateRef } from 'vue'
import { t } from '@/i18n'
import { HARNESS_STATUS_CHIPS, harnessStatusLabel } from '@/lib/labels'
import { useForgeClisStore } from '@/stores/forgeClis'
import ForgeLoginDialog from './ForgeLoginDialog.vue'

/**
 * `gh` and `glab`: install on demand and login to the forge.
 * `manage`: update and uninstall (settings).
 */
defineProps<{ manage?: boolean }>()

const store = useForgeClisStore()
const login = useTemplateRef<InstanceType<typeof ForgeLoginDialog>>('login')
const errors = ref<Partial<Record<ForgeKind, string>>>({})

onMounted(() => {
  void store.load()
  void store.loadTokens()
})

async function action(forge: ForgeKind, run: () => Promise<unknown>) {
  delete errors.value[forge]
  try {
    await run()
  } catch (e) {
    errors.value[forge] = (e as Error).message
  }
}

function connected(cli: ForgeCli): boolean {
  return store.tokens[cli.forge]?.cli === 'connected'
}

function chip(cli: ForgeCli): { label: string; class: string } {
  if (cli.status !== 'ready') {
    return { label: harnessStatusLabel(cli.status), class: HARNESS_STATUS_CHIPS[cli.status] }
  }
  return connected(cli)
    ? { label: t('login.connected'), class: 'chip-ok' }
    : { label: t('login.notConnected'), class: 'chip-warn' }
}

function details(cli: ForgeCli): string {
  const { command } = FORGE_CLIS[cli.forge]
  const host = store.tokens[cli.forge]?.cliHost
  if (cli.status !== 'ready') return `${command} v${cli.targetVersion}`
  const origin = cli.system ? ` (${t('devTools.system')})` : ''
  const state = connected(cli) ? t('forgeClis.connectedState') : t('forgeClis.disconnectedState')
  return `${command} v${cli.version ?? '?'}${origin}${host ? ` · ${host}` : ''} · ${state}`
}

function updatable(cli: ForgeCli): boolean {
  return cli.status === 'ready' && !cli.system && cli.version !== cli.targetVersion
}
</script>

<template>
  <div class="clis">
    <div v-for="cli in store.list" :key="cli.forge" class="cli">
      <span class="avatar" aria-hidden="true">{{ FORGE_CLIS[cli.forge].command.slice(0, 2) }}</span>
      <div class="cli-text">
        <span class="cli-name">{{ FORGE_CLIS[cli.forge].name }}</span>
        <span class="hint">
          {{ details(cli) }}
          <template v-if="manage && updatable(cli)">
            · {{ $t('devTools.available', { version: cli.targetVersion }) }}</template
          >
        </span>
        <span v-if="cli.status === 'error'" class="bad">{{ cli.error }}</span>
        <span v-if="errors[cli.forge]" class="bad" role="alert">{{ errors[cli.forge] }}</span>
      </div>
      <span class="chip" :class="chip(cli).class">{{ chip(cli).label }}</span>
      <div class="cli-actions">
        <button
          v-if="cli.status === 'absent' || cli.status === 'error'"
          type="button"
          class="btn btn-sm btn-primary"
          @click="action(cli.forge, () => store.install(cli.forge))"
        >
          {{ $t('devTools.install') }}
        </button>
        <template v-else-if="cli.status === 'ready'">
          <button
            v-if="manage && updatable(cli)"
            type="button"
            class="btn btn-sm"
            @click="action(cli.forge, () => store.install(cli.forge))"
          >
            {{ $t('devTools.update') }}
          </button>
          <button
            type="button"
            class="btn btn-sm"
            :class="{ 'btn-primary': !connected(cli) }"
            @click="login?.open(cli.forge, store.tokens[cli.forge]?.cliHost ?? '')"
          >
            {{ connected(cli) ? $t('forgeClis.reconnect') : $t('forgeClis.connect') }}
          </button>
          <button
            v-if="manage && !cli.system"
            type="button"
            class="btn btn-sm btn-ghost"
            @click="action(cli.forge, () => store.uninstall(cli.forge))"
          >
            {{ $t('devTools.uninstall') }}
          </button>
        </template>
      </div>
    </div>
    <ForgeLoginDialog ref="login" @checked="store.setTokens" />
  </div>
</template>

<style scoped>
.clis {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.cli {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: 10px;
}
.cli-text {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.cli-name {
  font-weight: 600;
}
.cli-actions {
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
  .cli {
    flex-wrap: wrap;
  }
  .cli-text {
    flex-basis: calc(100% - 44px);
  }
}
</style>
