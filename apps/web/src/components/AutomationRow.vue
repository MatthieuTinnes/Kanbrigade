<script setup lang="ts">
import type { Automation } from '@kanbrigade/shared'
import { computed } from 'vue'
import ProjectBadge from './ProjectBadge.vue'
import { useAutomationContext } from '@/composables/useAutomationContext'
import { useAutomationSwitch } from '@/composables/useAutomationSwitch'
import { useNow } from '@/composables/useNow'
import { STATE_CHIPS, stateLabel, summary } from '@/lib/automations'
import { errorText } from '@/lib/errors'
import { timeAgo } from '@/lib/format'

/** An automation among those of every project: what it does, how it goes, and its switch. */
const props = defineProps<{ automation: Automation; showProject?: boolean }>()

const now = useNow()
const ctx = useAutomationContext(() => props.automation.projectId)
const { toggle, error } = useAutomationSwitch(() => props.automation)
const sentence = computed(() => ctx.value && summary(props.automation, ctx.value))
const last = computed(() => props.automation.lastExecution)
const full = computed(() => props.automation.today >= props.automation.limits.perDay)
</script>

<template>
  <li :aria-label="automation.name">
    <div class="what">
      <ProjectBadge v-if="showProject" :project-id="automation.projectId" tag class="project" />
      <RouterLink
        :to="{
          name: 'automation',
          params: { projectId: automation.projectId, automationId: automation.id },
        }"
        class="name"
      >
        {{ automation.name }}
      </RouterLink>
      <span class="sentence">{{ sentence }}</span>
      <span v-if="automation.problem" class="error-text">{{ errorText(automation.problem) }}</span>
      <span v-else-if="automation.readError" class="error-text">
        {{ errorText(automation.readError) }}
      </span>
      <span v-if="error" class="error-text" role="alert">{{ error }}</span>
    </div>
    <div class="last">
      <RouterLink
        v-if="last"
        :to="{
          name: 'execution',
          params: { projectId: automation.projectId, executionId: last.id },
        }"
      >
        <span class="chip" :class="STATE_CHIPS[last.state]">{{ stateLabel(last.state) }}</span>
        {{ timeAgo(last.at, now) }}
      </RouterLink>
      <span v-else>{{ $t('automations.neverRun') }}</span>
      <span :class="{ full }">
        {{ $t('automations.today', { n: automation.today, max: automation.limits.perDay }) }}
      </span>
    </div>
    <label class="check">
      <input
        type="checkbox"
        role="switch"
        :checked="automation.enabled"
        :aria-label="$t('automations.enable', { name: automation.name })"
        @change="toggle"
      />
      <span class="state">
        {{ automation.enabled ? $t('automations.on') : $t('automations.off') }}
      </span>
    </label>
  </li>
</template>

<style scoped>
li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 160px 112px;
  align-items: center;
  gap: 6px 20px;
  padding: 12px 16px;
}
li + li {
  border-top: 1px solid var(--border-soft);
}
.what {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 13px;
  overflow-wrap: anywhere;
}
.project {
  align-self: flex-start;
  font-size: 12px;
}
.name {
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
  text-decoration: none;
}
.name:hover {
  color: var(--text);
  text-decoration: underline;
}
.sentence {
  color: var(--muted);
}
.last {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  font-size: 12px;
  color: var(--subtle);
}
.last a {
  color: inherit;
  text-decoration: none;
}
.full {
  color: var(--warn-text);
  font-weight: 600;
}
.check input {
  flex: 0 0 auto;
}
.check {
  min-height: 40px;
  font-size: 13px;
  color: var(--muted);
}
@media (max-width: 720px) {
  li {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .last {
    grid-row: 2;
    flex-flow: row wrap;
    align-items: center;
    gap: 4px 12px;
  }
  .check {
    grid-row: 1 / 3;
    grid-column: 2;
    align-self: start;
    min-width: 40px;
    justify-content: flex-end;
  }
  /* The switch says it, and the sentence needs the room. */
  .state {
    display: none;
  }
}
</style>
