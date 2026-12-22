<script setup lang="ts">
import type { JournalEntry } from '@kanbrigade/shared'
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import AutomationCard from '@/components/AutomationCard.vue'
import AutomationTemplates from '@/components/AutomationTemplates.vue'
import ExecutionRow from '@/components/ExecutionRow.vue'
import { useAutomationContext } from '@/composables/useAutomationContext'
import { useNow } from '@/composables/useNow'
import { entryText, STATE_CHIPS, stateLabel } from '@/lib/automations'
import { errorText } from '@/lib/errors'
import { timeAgo } from '@/lib/format'
import { useAutomationsStore } from '@/stores/automations'
import { useProjectsStore } from '@/stores/projects'

const props = defineProps<{ projectId: string }>()

const router = useRouter()
const now = useNow()
const projects = useProjectsStore()
const automations = useAutomationsStore()
const project = computed(() => projects.byId(props.projectId))
const ctx = useAutomationContext(() => props.projectId)
const error = ref<string>()

const load = async (id: string) => {
  error.value = undefined
  try {
    await Promise.all([automations.load(id), automations.loadStatus(id)])
  } catch (e) {
    error.value = (e as Error).message
  }
}
watch(() => props.projectId, load, { immediate: true })

const rules = computed(() => automations.rules[props.projectId])
const waiting = computed(() => automations.waiting(props.projectId))
const active = computed(() => automations.active(props.projectId))
const settings = computed(() => automations.settings[props.projectId])
const status = computed(() => automations.status[props.projectId])
const choosing = ref(false)

/** Runs a change; what the server kept shows either way. */
async function attempt(change: () => Promise<unknown>) {
  error.value = undefined
  try {
    await change()
  } catch (e) {
    error.value = (e as Error).message
  }
}
async function toggle(event: Event) {
  const box = event.target as HTMLInputElement
  await attempt(() => automations.updateSettings(props.projectId, { enabled: box.checked }))
  box.checked = settings.value?.enabled ?? true
}
const checking = ref(false)
async function check() {
  checking.value = true
  await attempt(() => automations.poll(props.projectId))
  checking.value = false
}
// ── Journal ──

const PAGE = 30
const lines = ref(PAGE)
watch(
  () => props.projectId,
  () => (lines.value = PAGE),
)
const journal = computed(() => automations.journals[props.projectId] ?? [])
const chip = (entry: JournalEntry) =>
  entry.execution
    ? STATE_CHIPS[entry.execution.state]
    : entry.outcome === 'refused'
      ? 'chip-danger'
      : 'chip-warn'
const label = (entry: JournalEntry) => (entry.execution ? stateLabel(entry.execution.state) : null)

async function launch(entry: JournalEntry) {
  await attempt(async () => {
    const { projectId, id } = await automations.launchEntry(entry)
    await router.push({ name: 'execution', params: { projectId, executionId: id } })
  })
}
</script>

<template>
  <div>
    <header class="page-header">
      <nav :aria-label="$t('common.breadcrumb')" class="breadcrumb">
        <span class="scope scope-project">{{ $t('sidebar.project') }}</span>
        <RouterLink :to="{ name: 'board', params: { projectId } }">
          {{ project?.name ?? projectId }}
        </RouterLink>
      </nav>
      <div class="row">
        <h1>{{ $t('nav.automations') }}</h1>
        <label v-if="settings" class="check">
          <input
            type="checkbox"
            role="switch"
            :checked="settings.enabled"
            :aria-label="$t('automations.mainSwitch')"
            @change="toggle"
          />
          {{ settings.enabled ? $t('automations.on') : $t('automations.off') }}
        </label>
        <span class="spacer"></span>
        <template v-if="status?.forge && settings?.enabled && rules?.length">
          <span v-if="status.lastAt" class="hint">
            {{ $t('automations.lastCheck', { ago: timeAgo(status.lastAt, now) }) }}
          </span>
          <button class="btn" :disabled="checking" @click="check">
            {{ $t('automations.checkNow') }}
          </button>
        </template>
        <button
          v-if="rules?.length"
          class="btn btn-primary"
          :aria-expanded="choosing"
          @click="choosing = !choosing"
        >
          <AppIcon name="plus" :size="16" />{{ $t('automations.new') }}
        </button>
      </div>
      <p v-if="settings && !settings.enabled" class="banner">{{ $t('automations.offBanner') }}</p>
      <p v-if="status?.error" class="banner danger" role="alert">
        {{ $t('automations.forgeError', { error: errorText(status.error) }) }}
        <RouterLink :to="{ name: 'settings' }">{{ $t('automations.forgeSettings') }}</RouterLink>
      </p>
    </header>

    <p v-if="error" class="empty error-text" role="alert">{{ error }}</p>
    <p v-if="!rules || !ctx" class="empty">{{ error ? '' : $t('common.loading') }}</p>
    <div v-else class="page-body">
      <div class="page-main">
        <section v-if="!rules.length || choosing" aria-labelledby="new-title">
          <h2 id="new-title" class="section-title">
            {{ rules.length ? $t('automations.startFrom') : $t('automations.empty') }}
          </h2>
          <AutomationTemplates :project-id="projectId" :forge="ctx.forge" />
        </section>

        <section v-if="waiting.length" aria-labelledby="waiting-title">
          <h2 id="waiting-title" class="section-title">{{ $t('automations.yourTurn') }}</h2>
          <ExecutionRow v-for="e in waiting" :key="e.id" :execution="e" />
        </section>

        <section v-if="active.length" aria-labelledby="active-title">
          <h2 id="active-title" class="section-title">{{ $t('automations.ongoing') }}</h2>
          <ExecutionRow v-for="e in active" :key="e.id" :execution="e" />
        </section>

        <section v-if="rules.length" aria-labelledby="rules-title">
          <h2 id="rules-title" class="section-title">{{ $t('automations.list') }}</h2>
          <AutomationCard v-for="a in rules" :key="a.id" :automation="a" :context="ctx" />
        </section>

        <section v-if="rules.length || journal.length" aria-labelledby="journal-title">
          <h2 id="journal-title" class="section-title">{{ $t('automations.journal') }}</h2>
          <p v-if="!journal.length" class="card empty">{{ $t('automations.journalEmpty') }}</p>
          <ul v-else class="card journal">
            <li v-for="entry in journal.slice(0, lines)" :key="entry.id">
              <span class="when">{{ timeAgo(entry.at, now) }}</span>
              <span class="what">
                <RouterLink
                  v-if="entry.execution"
                  :to="{
                    name: 'execution',
                    params: { projectId, executionId: entry.execution.id },
                  }"
                >
                  {{ entry.title }}
                </RouterLink>
                <a v-else-if="entry.url" :href="entry.url" target="_blank" rel="noopener">
                  {{ entry.title }}
                </a>
                <span v-else>{{ entry.title }}</span>
                <span class="details">
                  {{ entry.automationName
                  }}<template v-if="entryText(entry)"> · {{ entryText(entry) }}</template>
                </span>
              </span>
              <span class="chip" :class="chip(entry)">
                {{ label(entry) ?? $t(`automations.outcomes.${entry.outcome}`) }}
              </span>
              <button
                v-if="entry.launchable"
                class="btn btn-sm"
                :disabled="automations.isOff(projectId)"
                @click="launch(entry)"
              >
                {{ $t('automations.preview.launch') }}
              </button>
            </li>
          </ul>
          <button v-if="journal.length > lines" class="btn btn-sm more" @click="lines += PAGE">
            {{ $t('automations.journalMore') }}
          </button>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.page-main > section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.banner {
  margin: 0;
  padding: 10px 14px;
  border-radius: var(--radius);
  background: var(--warn-soft);
  color: var(--warn-text);
}
.banner.danger {
  background: var(--danger-soft);
  color: var(--danger);
}
.journal {
  margin: 0;
  padding: 0 16px;
  list-style: none;
}
.journal li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  padding: 10px 0;
}
.journal li + li {
  border-top: 1px solid var(--border-soft);
}
.when {
  flex: 0 0 90px;
  font-size: 12px;
  color: var(--subtle);
}
.what {
  flex: 1 1 200px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow-wrap: anywhere;
}
.details,
.hint {
  margin: 0;
  font-size: 12px;
  color: var(--subtle);
}
@media (max-width: 700px) {
  .when {
    flex-basis: 100%;
  }
}
.more {
  align-self: center;
}
</style>
