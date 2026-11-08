<script setup lang="ts">
import {
  WORKFLOW_TEMPLATES,
  WorkflowTemplateId,
  type WorkflowTemplateId as TemplateId,
} from '@kanbrigade/shared'
import { columnTitle } from '@/lib/labels'
import { ACCESS_COLORS, roleAccess } from '@/lib/workflow'

/** The workflow templates, as choices with a preview of their columns. */
defineProps<{ name: string; current?: TemplateId }>()
const selected = defineModel<TemplateId>()

function dot(role: string | undefined): Record<string, string> {
  const access = role ? roleAccess(role) : undefined
  return access ? { background: ACCESS_COLORS[access] } : {}
}
</script>

<template>
  <div class="templates">
    <label v-for="id in WorkflowTemplateId" :key="id" class="choice template">
      <input v-model="selected" type="radio" :name="name" :value="id" />
      <span class="choice-text">
        <span class="choice-title">
          {{ $t(`workflowTemplates.${id}.name`) }}
          <span v-if="current === id" class="chip chip-outline">{{
            $t('workflowTemplates.current')
          }}</span>
        </span>
        <span class="choice-desc">{{ $t(`workflowTemplates.${id}.desc`) }}</span>
        <span class="pipeline" :aria-label="$t('workflowTemplates.columns')">
          <template v-for="(column, index) in WORKFLOW_TEMPLATES[id].columns" :key="column.id">
            <span v-if="index" class="arrow" aria-hidden="true">›</span>
            <span class="step">
              <span
                class="dot"
                :class="{ 'no-agent': !column.agent }"
                :style="dot(column.agent)"
                aria-hidden="true"
              ></span>
              {{ columnTitle(column.id, WORKFLOW_TEMPLATES[id]) }}
            </span>
          </template>
        </span>
      </span>
    </label>
    <p class="legend hint">
      <span
        ><span class="dot" :style="{ background: ACCESS_COLORS.read }"></span
        >{{ $t('agentProfiles.access.read') }}</span
      >
      <span
        ><span class="dot" :style="{ background: ACCESS_COLORS.execute }"></span
        >{{ $t('agentProfiles.access.execute') }}</span
      >
      <span
        ><span class="dot" :style="{ background: ACCESS_COLORS.write }"></span
        >{{ $t('agentProfiles.access.write') }}</span
      >
      <span><span class="dot no-agent"></span>{{ $t('workflow.noAgent') }}</span>
    </p>
  </div>
</template>

<style scoped>
.templates {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 10px;
}
.choice-title {
  display: flex;
  align-items: center;
  gap: 8px;
}
.pipeline {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  margin-top: 6px;
}
.step {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border-radius: 6px;
  background: var(--chip);
  font-size: 12px;
  color: var(--text-secondary);
}
.arrow {
  color: var(--subtle);
  font-size: 12px;
}
.dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 2px;
  flex: none;
}
.dot.no-agent {
  border: 1.5px solid var(--subtle);
  background: transparent;
  box-sizing: border-box;
}
.legend {
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  gap: 6px 18px;
  margin: 0;
  font-size: 12px;
  color: var(--subtle);
}
.legend > span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
</style>
