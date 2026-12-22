<script setup lang="ts">
import { TRIGGER_TYPES, type TriggerType } from '@kanbrigade/shared'
import { computed } from 'vue'
import AppIcon from './AppIcon.vue'
import { TEMPLATE_ICONS, TEMPLATE_IDS, type TemplateId } from '@/lib/automation-templates'
import { errorText } from '@/lib/errors'

/** Starting points of a new automation, and the empty form. */
const props = defineProps<{ projectId: string; forge: boolean }>()

const TRIGGERS: Partial<Record<TemplateId, TriggerType>> = { weeklyAudit: 'schedule' }
const templates = computed(() =>
  TEMPLATE_IDS.map((id) => ({
    id,
    possible: props.forge || !TRIGGER_TYPES[TRIGGERS[id] ?? 'pullRequest'].needsForge,
  })),
)
const to = (template?: TemplateId) => ({
  name: 'automation-new',
  params: { projectId: props.projectId },
  query: template && { template },
})
</script>

<template>
  <ul class="templates">
    <li v-for="{ id, possible } in templates" :key="id">
      <component
        :is="possible ? 'RouterLink' : 'span'"
        :to="possible ? to(id) : undefined"
        class="card template"
        :class="{ off: !possible }"
      >
        <AppIcon :name="TEMPLATE_ICONS[id]" :size="18" />
        <span class="choice-text">
          <span class="choice-title">{{ $t(`automations.templates.${id}.name`) }}</span>
          <span class="choice-desc">
            {{
              possible
                ? $t(`automations.templates.${id}.desc`)
                : errorText({ code: 'automationNeedsForge' })
            }}
          </span>
        </span>
      </component>
    </li>
    <li>
      <RouterLink :to="to()" class="card template">
        <AppIcon name="plus" :size="18" />
        <span class="choice-text">
          <span class="choice-title">{{ $t('automations.blank') }}</span>
          <span class="choice-desc">{{ $t('automations.blankDesc') }}</span>
        </span>
      </RouterLink>
    </li>
  </ul>
</template>

<style scoped>
.templates {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
  gap: 12px;
}
.template {
  display: flex;
  gap: 12px;
  height: 100%;
  padding: 14px 16px;
  color: var(--text);
  text-decoration: none;
}
a.template:hover {
  border-color: var(--accent);
  color: var(--text);
}
.template svg {
  flex: 0 0 auto;
  margin-top: 2px;
  color: var(--accent);
}
.off {
  opacity: 0.6;
}
</style>
