<script setup lang="ts">
import type { Project, Ticket } from '@kanbrigade/shared'
import { prNumber } from '@kanbrigade/shared'
import { computed, onScopeDispose, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import { t } from '@/i18n'
import { dateTime, duration, timeAgo } from '@/lib/format'
import { columnTitle } from '@/lib/labels'
import { frontmatterLines, frontmatterText } from '@/lib/ticket-frontmatter'

/** « Metadata » tab: the ticket's YAML header, as cards or as the raw file header. Read only. */
const props = defineProps<{ ticket: Ticket; project: Project; now: number }>()

const view = ref<'cards' | 'yaml'>('cards')
/** What was just copied: its button shows a check for a moment. */
const copied = ref<string>()
let timer: ReturnType<typeof setTimeout> | undefined
onScopeDispose(() => clearTimeout(timer))

const fileName = computed(
  () =>
    `${props.project.ticketStore === 'repo' ? '.kanban' : 'tickets'}/${props.ticket.id}-${props.ticket.slug}.md`,
)
const lines = computed(() => frontmatterLines(props.ticket))
const omitted = computed(() =>
  (['doneAt', 'archivedAt'] as const).filter((key) => props.ticket[key] === undefined),
)
const pr = computed(() => prNumber(props.ticket.prUrl))
const prHost = computed(() => props.ticket.prUrl?.replace(/^https?:\/\//, ''))
const lifetime = computed(() => {
  const value = duration(props.ticket.createdAt, props.ticket.doneAt, props.now)
  return props.ticket.doneAt
    ? t('ticket.metadata.doneIn', { duration: value })
    : t('ticket.metadata.openFor', { duration: value })
})

async function copy(key: string, text: string) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    return
  }
  copied.value = key
  clearTimeout(timer)
  timer = setTimeout(() => (copied.value = undefined), 1600)
}

const fieldTitle = (key: string) => t('ticket.metadata.field', { key })
</script>

<template>
  <section :aria-label="t('ticket.metadata.title')" class="metadata">
    <div class="head">
      <div class="intro">
        <h2>{{ t('ticket.metadata.title') }}</h2>
        <i18n-t keypath="ticket.metadata.intro" tag="p" scope="global">
          <template #file>
            <span class="mono file">{{ fileName }}</span>
          </template>
        </i18n-t>
      </div>
      <div class="seg" role="group" :aria-label="t('ticket.metadata.view')">
        <button type="button" :aria-pressed="view === 'cards'" @click="view = 'cards'">
          {{ t('ticket.metadata.cards') }}
        </button>
        <button type="button" :aria-pressed="view === 'yaml'" @click="view = 'yaml'">
          {{ t('ticket.metadata.yaml') }}
        </button>
      </div>
    </div>

    <div v-if="view === 'cards'" class="grid">
      <section class="card group" aria-labelledby="md-identity">
        <h3 id="md-identity">{{ t('ticket.metadata.identity') }}</h3>
        <dl>
          <div class="row">
            <dt :title="fieldTitle('id')">{{ t('ticket.metadata.id') }}</dt>
            <dd>
              <span class="mono">{{ ticket.id }}</span>
              <button
                type="button"
                class="icon-btn"
                :aria-label="t('ticket.metadata.copy', { what: t('ticket.metadata.id') })"
                :title="copied === 'id' ? t('ticket.metadata.copied') : undefined"
                @click="copy('id', String(ticket.id))"
              >
                <AppIcon :name="copied === 'id' ? 'check' : 'copy'" :size="16" />
              </button>
            </dd>
          </div>
          <div class="row">
            <dt :title="fieldTitle('title')">{{ t('ticket.metadata.titleField') }}</dt>
            <dd class="strong">{{ ticket.title }}</dd>
          </div>
        </dl>
      </section>

      <section class="card group" aria-labelledby="md-workflow">
        <h3 id="md-workflow">{{ t('ticket.metadata.workflow') }}</h3>
        <dl>
          <div class="row">
            <dt :title="fieldTitle('status')">{{ t('ticket.metadata.status') }}</dt>
            <dd>
              <span class="chip chip-info">{{ columnTitle(ticket.status, project.workflow) }}</span>
              <span class="hint">{{ t('ticket.metadata.statusHint') }}</span>
            </dd>
          </div>
          <div class="row">
            <dt :title="fieldTitle('position')">{{ t('ticket.metadata.position') }}</dt>
            <dd>
              <span class="mono">{{ ticket.position }}</span>
              <span class="hint">{{ t('ticket.metadata.positionHint') }}</span>
            </dd>
          </div>
        </dl>
      </section>

      <section class="card group" aria-labelledby="md-git">
        <h3 id="md-git">{{ t('ticket.metadata.git') }}</h3>
        <dl>
          <div class="row">
            <dt :title="fieldTitle('branch')">{{ t('ticket.metadata.branch') }}</dt>
            <dd>
              <template v-if="ticket.branch">
                <span class="mono branch">{{ ticket.branch }}</span>
                <button
                  type="button"
                  class="icon-btn end"
                  :aria-label="t('ticket.metadata.copy', { what: t('ticket.metadata.branch') })"
                  :title="copied === 'branch' ? t('ticket.metadata.copied') : undefined"
                  @click="copy('branch', ticket.branch)"
                >
                  <AppIcon :name="copied === 'branch' ? 'check' : 'copy'" :size="16" />
                </button>
              </template>
              <span v-else class="hint">{{ t('ticket.branchLater') }}</span>
            </dd>
          </div>
          <div class="row">
            <dt :title="fieldTitle('prUrl')">{{ t('ticket.metadata.pullRequest') }}</dt>
            <dd>
              <template v-if="ticket.prUrl">
                <a :href="ticket.prUrl" target="_blank" rel="noopener" class="pr">
                  {{ t('ticket.metadata.openPr', { pr: pr ? `#${pr}` : '' }) }}
                  <AppIcon name="external" :size="14" />
                </a>
                <span class="hint mono full">{{ prHost }}</span>
              </template>
              <span v-else class="hint">{{ t('ticket.prNotOpen') }}</span>
            </dd>
          </div>
        </dl>
      </section>

      <section class="card timeline" aria-labelledby="md-timeline">
        <div class="timeline-head">
          <h3 id="md-timeline">{{ t('ticket.metadata.timeline') }}</h3>
          <span class="hint">{{ lifetime }}</span>
        </div>
        <dl class="steps">
          <div class="step">
            <dt :title="fieldTitle('createdAt')">{{ t('ticket.metadata.createdAt') }}</dt>
            <dd>
              <time :datetime="ticket.createdAt">{{ dateTime(ticket.createdAt) }}</time>
              <span class="hint">{{ timeAgo(ticket.createdAt, now) }}</span>
            </dd>
          </div>
          <div class="step">
            <dt :title="fieldTitle('updatedAt')">{{ t('ticket.metadata.updatedAt') }}</dt>
            <dd>
              <time :datetime="ticket.updatedAt">{{ dateTime(ticket.updatedAt) }}</time>
              <span class="hint">{{ timeAgo(ticket.updatedAt, now) }}</span>
            </dd>
          </div>
          <div class="step" :class="{ todo: !ticket.doneAt }">
            <dt :title="fieldTitle('doneAt')">{{ t('ticket.metadata.doneAt') }}</dt>
            <dd v-if="ticket.doneAt">
              <time :datetime="ticket.doneAt">{{ dateTime(ticket.doneAt) }}</time>
              <span class="hint">{{ timeAgo(ticket.doneAt, now) }}</span>
            </dd>
            <dd v-else class="hint">{{ t('ticket.metadata.notDone') }}</dd>
          </div>
          <div class="step" :class="{ todo: !ticket.archivedAt }">
            <dt :title="fieldTitle('archivedAt')">{{ t('ticket.metadata.archivedAt') }}</dt>
            <dd v-if="ticket.archivedAt">
              <time :datetime="ticket.archivedAt">{{ dateTime(ticket.archivedAt) }}</time>
              <span class="hint">{{ timeAgo(ticket.archivedAt, now) }}</span>
            </dd>
            <dd v-else class="hint">{{ t('ticket.metadata.notArchived') }}</dd>
          </div>
        </dl>
      </section>
    </div>

    <template v-else>
      <div class="card yaml">
        <div class="yaml-bar">
          <span class="mono file">{{ fileName }}</span>
          <button type="button" class="btn btn-md" @click="copy('yaml', frontmatterText(ticket))">
            <AppIcon :name="copied === 'yaml' ? 'check' : 'copy'" :size="16" />
            {{ copied === 'yaml' ? t('ticket.metadata.copied') : t('ticket.metadata.copyYaml') }}
          </button>
        </div>
        <div class="code" role="region" tabindex="0" :aria-label="fileName">
          <div class="ln"><span class="n">1</span><span class="dl">---</span></div>
          <div v-for="(line, i) in lines" :key="line.key" class="ln">
            <span class="n">{{ i + 2 }}</span>
            <span
              ><span class="k">{{ line.key }}</span
              ><span class="dl">: </span
              ><span :class="line.kind === 'number' ? 'nb' : 's'">{{ line.value }}</span></span
            >
          </div>
          <div class="ln">
            <span class="n">{{ lines.length + 2 }}</span
            ><span class="dl">---</span>
          </div>
        </div>
      </div>
      <p v-if="omitted.length" class="hint">
        {{ t('ticket.metadata.optionalOmitted', { keys: omitted.join(', ') }) }}
      </p>
    </template>
  </section>
</template>

<style scoped>
.metadata {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 16px;
}
.intro {
  flex: 1 1 280px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.intro h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}
.intro p {
  margin: 0;
  font-size: 13px;
  line-height: 1.45;
  color: var(--subtle);
}
.file {
  font-size: 12px;
  color: var(--muted);
}
.seg {
  display: inline-flex;
  padding: 3px;
  border-radius: 10px;
  background: var(--segmented);
}
.seg button {
  min-height: 32px;
  padding: 0 14px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
  font-size: 13px;
  font-weight: 500;
}
.seg button[aria-pressed='true'] {
  background: var(--segmented-active);
  color: var(--text);
  font-weight: 600;
  box-shadow: 0 1px 2px var(--shadow);
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(300px, 100%), 1fr));
  gap: 16px;
  align-items: start;
}
.group {
  overflow: hidden;
}
h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}
.group h3 {
  padding: 16px 20px 12px;
}
dl {
  margin: 0;
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 16px;
  padding: 14px 20px;
  border-top: 1px solid var(--border-soft);
}
dt {
  font-size: 12px;
  font-weight: 600;
  color: var(--subtle);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}
.row dt {
  flex: 0 0 112px;
}
.row dd {
  flex: 1 1 180px;
  min-width: 0;
  margin: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  font-size: 14px;
  overflow-wrap: anywhere;
}
.strong {
  font-weight: 500;
}
.hint {
  font-size: 12px;
  color: var(--subtle);
}
.full {
  flex: 1 1 100%;
}
.branch {
  font-size: 13px;
}
.pr {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 500;
}
.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  margin: -6px 0;
  padding: 0;
  border: 0;
  border-radius: var(--radius);
  background: transparent;
  color: var(--subtle);
}
.icon-btn:hover {
  background: var(--chip);
  color: var(--text);
}
.icon-btn.end {
  margin-left: auto;
}
.timeline {
  grid-column: 1 / -1;
  padding: 16px 20px 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.timeline-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 12px;
}
.steps {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr));
  gap: 16px 20px;
}
.step {
  position: relative;
  padding-top: 16px;
}
.step::before {
  content: '';
  position: absolute;
  inset: 0 0 auto;
  height: 4px;
  border-radius: 2px;
  background: var(--accent);
}
.step.todo::before {
  height: 0;
  background: transparent;
  border-top: 2px dashed var(--border-hover);
}
.step dd {
  margin: 6px 0 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 14px;
}
.step dd:not(.hint) time {
  font-weight: 500;
}
.step dd.hint {
  font-size: 14px;
}
.yaml {
  overflow: hidden;
}
.yaml-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 8px 8px 20px;
  border-bottom: 1px solid var(--border-soft);
  background: var(--surface-subtle);
}
.yaml-bar .file {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.yaml-bar .btn {
  gap: 8px;
}
.code {
  margin: 0;
  padding: 16px 0;
  overflow-x: auto;
  font-family: var(--mono);
  font-size: 13px;
  line-height: 1.7;
}
.code > .ln {
  width: max-content;
  min-width: calc(100% - 40px);
  white-space: pre;
}
.ln {
  display: flex;
  gap: 16px;
  padding: 0 20px;
}
.n {
  flex: 0 0 20px;
  text-align: right;
  color: var(--subtle);
  user-select: none;
}
.k {
  color: var(--accent-strong);
}
.s {
  color: var(--ok-text);
}
.nb {
  color: var(--warn-text);
}
.dl {
  color: var(--subtle);
}
@media (max-width: 640px) {
  .seg button,
  .yaml-bar .btn {
    min-height: 44px;
  }
  .icon-btn {
    width: 44px;
    height: 44px;
  }
}
</style>
