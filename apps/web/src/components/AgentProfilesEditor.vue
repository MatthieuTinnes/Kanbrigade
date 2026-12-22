<script setup lang="ts">
import {
  AGENT_LABELS,
  BUILTIN_PROFILES,
  defaultRolePrompt,
  isBuiltinProfile,
  PlatformTool,
  RepoAccess,
  SLUG_PATTERN,
  slugify,
  CHAT_ROLE,
  type AgentProfile,
  type Effort,
  type HarnessId,
} from '@kanbrigade/shared'
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { currentLocale } from '@/i18n'
import { columnLabel, profileLabel } from '@/lib/labels'
import { ACCESS_COLORS, profileUses } from '@/lib/workflow'
import { useAutomationsStore } from '@/stores/automations'
import { useHarnessesStore } from '@/stores/harnesses'
import { useProjectsStore } from '@/stores/projects'
import { useSettingsStore } from '@/stores/settings'
import AppIcon from './AppIcon.vue'
import EffortSelect from './EffortSelect.vue'

/**
 * The library of agent profiles: rights on the repository, platform tools and instructions.
 * `savedIds`: profiles already saved, whose id is fixed.
 */
const props = defineProps<{ savedIds: string[] }>()
const profiles = defineModel<AgentProfile[]>({ required: true })

const { t } = useI18n()
const settings = useSettingsStore()
const harnesses = useHarnessesStore()
const projects = useProjectsStore()
const automations = useAutomationsStore()

onMounted(() => {
  void harnesses.ensure().catch(() => undefined)
  void settings.loadModels()
})

const selectedId = ref(profiles.value[0]?.id ?? 'spec')
const selected = computed(() => profiles.value.find((p) => p.id === selectedId.value))
watch(
  () => profiles.value.map((p) => p.id),
  (ids) => {
    if (!ids.includes(selectedId.value)) selectedId.value = ids[0] ?? 'spec'
  },
)

const saved = (id: string) => props.savedIds.includes(id)

// The automations of every project: they launch profiles too.
watch(
  () => projects.projects.map((p) => p.id),
  (ids, known = []) => {
    for (const id of ids) {
      if (!known.includes(id)) void automations.loadRules(id).catch(() => undefined)
    }
  },
  { immediate: true },
)

const usages = computed(
  () =>
    new Map(
      profiles.value.map((p) => [p.id, profileUses(p.id, projects.projects, automations.rules)]),
    ),
)

/** "4 columns · 1 automation", or that nothing launches the profile. */
function usageText(id: string): string {
  const { columns, automations: rules } = usages.value.get(id)!
  const parts = [
    ...(columns.length ? [t('agentProfiles.inColumns', columns.length)] : []),
    ...(rules.length ? [t('agentProfiles.inAutomations', rules.length)] : []),
  ]
  return parts.join(' · ') || t('agentProfiles.unused')
}

/** Everything that launches the selected profile: "notebook › Review". */
const selectedUses = computed(() => {
  const uses = usages.value.get(selectedId.value)
  if (!uses) return []
  return [
    ...uses.columns.map(({ project, column }) => `${project} › ${columnLabel(column, column.id)}`),
    ...uses.automations.map(({ project, automation }) =>
      t('agentProfiles.automationUse', { project, name: automation.name }),
    ),
  ]
})

function patch(changes: Partial<AgentProfile>) {
  profiles.value = profiles.value.map((p) => {
    if (p.id !== selectedId.value) return p
    const next = { ...p, ...changes }
    // Pushing a branch and opening a PR need the write access.
    if (next.access !== 'write') {
      next.git = false
      next.tools = next.tools.filter((tool) => tool !== 'set_pull_request')
    }
    if (next.harness === undefined) delete next.harness
    if (!next.effort) delete next.effort
    return next
  })
}

function setTool(tool: PlatformTool, on: boolean) {
  const tools = selected.value?.tools ?? []
  patch({
    tools: PlatformTool.options.filter((t) => (t === tool ? on : tools.includes(t))),
  })
}

/** Free id from a name: `audit`, `audit-2`… */
function freeId(name: string): string {
  const base = slugify(name).slice(0, 36) || 'agent'
  const taken = new Set([...profiles.value.map((p) => p.id), CHAT_ROLE])
  let id = SLUG_PATTERN.test(base) ? base : 'agent'
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
  return id
}

function add(from?: AgentProfile) {
  const name = from
    ? t('agentProfiles.copyOf', { name: profileLabel(from) })
    : t('agentProfiles.newName')
  const profile: AgentProfile = from
    ? { ...from, tools: [...from.tools], id: freeId(name), name }
    : {
        id: freeId(name),
        name,
        access: 'read',
        tools: ['ask_user'],
        git: false,
        model: '',
        prompt: '',
      }
  if (from && !from.prompt.trim()) profile.prompt = defaultRolePrompt(from.id, currentLocale())
  profiles.value = [...profiles.value, profile]
  selectedId.value = profile.id
}

function reset() {
  promptDraft.value = undefined
  const builtin = BUILTIN_PROFILES.find((p) => p.id === selectedId.value)
  if (builtin) patch({ ...builtin, tools: [...builtin.tools] })
}

function remove() {
  profiles.value = profiles.value.filter((p) => p.id !== selectedId.value)
}

function setId(value: string) {
  const from = selectedId.value
  profiles.value = profiles.value.map((p) => (p.id === from ? { ...p, id: value } : p))
  selectedId.value = value
}

const idError = computed(() => {
  const profile = selected.value
  if (!profile || saved(profile.id)) return undefined
  if (!SLUG_PATTERN.test(profile.id) || profile.id === CHAT_ROLE) {
    return t('agentProfiles.idInvalid')
  }
  if (profiles.value.filter((p) => p.id === profile.id).length > 1) {
    return t('agentProfiles.idTaken')
  }
  return undefined
})

const removable = computed(
  () => selected.value && !isBuiltinProfile(selected.value.id) && !selectedUses.value.length,
)

/** Harness the model list follows: the profile's, else the first installed. */
const harness = computed<HarnessId>(() => selected.value?.harness ?? harnesses.ready[0] ?? 'claude')

/** Default prompt of a built-in profile, in the interface's language; empty for the others. */
const defaultPrompt = computed(() =>
  selected.value ? defaultRolePrompt(selected.value.id, currentLocale()) : '',
)
/** What is being typed, so that emptying the field does not bring the default back. */
const promptDraft = ref<string>()
watch(selectedId, () => (promptDraft.value = undefined))

/** The profile's prompt, else its default: shown as editable text, not as a placeholder. */
const promptShown = computed(
  () => promptDraft.value ?? (selected.value?.prompt || defaultPrompt.value),
)

/** Left as the default (or emptied), nothing is stored: the prompt follows the language. */
function setPrompt(value: string) {
  promptDraft.value = value
  const own = value.trim() && value.trim() !== defaultPrompt.value.trim()
  patch({ prompt: own ? value : '' })
}
</script>

<template>
  <div class="profiles">
    <div class="library">
      <div class="library-head">
        <button type="button" class="btn btn-md" @click="add()">
          <AppIcon name="plus" :size="16" :stroke-width="2" />
          {{ $t('agentProfiles.new') }}
        </button>
      </div>
      <ul class="list" role="list">
        <li v-for="p in profiles" :key="p.id">
          <button
            type="button"
            class="profile"
            :aria-pressed="p.id === selectedId"
            @click="selectedId = p.id"
          >
            <span class="avatar" aria-hidden="true">{{
              profileLabel(p).charAt(0).toUpperCase()
            }}</span>
            <span class="profile-text">
              <span class="profile-name">
                {{ profileLabel(p) }}
                <span v-if="isBuiltinProfile(p.id)" class="chip chip-outline">{{
                  $t('agentProfiles.builtin')
                }}</span>
              </span>
              <span class="profile-access">
                <span class="dot" :style="{ background: ACCESS_COLORS[p.access] }"></span>
                {{ $t(`agentProfiles.access.${p.access}`) }}
              </span>
              <span class="profile-usage">{{ usageText(p.id) }}</span>
            </span>
          </button>
        </li>
      </ul>
    </div>

    <div v-if="selected" class="editor">
      <div class="editor-head">
        <h3>{{ profileLabel(selected) }}</h3>
        <button type="button" class="btn btn-md" @click="add(selected)">
          {{ $t('agentProfiles.duplicate') }}
        </button>
        <button
          v-if="isBuiltinProfile(selected.id)"
          type="button"
          class="btn btn-md"
          @click="reset"
        >
          {{ $t('agentProfiles.reset') }}
        </button>
      </div>

      <div class="grid">
        <div class="field">
          <label for="profile-name">{{ $t('agentProfiles.name') }}</label>
          <input
            id="profile-name"
            class="input"
            maxlength="60"
            :value="profileLabel(selected)"
            @input="patch({ name: ($event.target as HTMLInputElement).value })"
          />
        </div>
        <div class="field">
          <label for="profile-id">{{ $t('agentProfiles.id') }}</label>
          <input
            id="profile-id"
            class="input mono"
            :value="selected.id"
            :disabled="saved(selected.id)"
            :aria-invalid="Boolean(idError)"
            @change="setId(($event.target as HTMLInputElement).value.trim())"
          />
          <span class="hint" :class="{ invalid: idError }">{{
            idError ??
            (saved(selected.id) ? $t('agentProfiles.idFixed') : $t('agentProfiles.idNew'))
          }}</span>
        </div>
      </div>

      <fieldset>
        <legend>{{ $t('agentProfiles.accessTitle') }}</legend>
        <span class="hint">{{ $t('agentProfiles.accessHint') }}</span>
        <div class="choices">
          <label v-for="access in RepoAccess.options" :key="access" class="choice">
            <input
              type="radio"
              name="profile-access"
              :checked="selected.access === access"
              @change="patch({ access })"
            />
            <span class="choice-text">
              <span class="choice-title">
                <span class="dot" :style="{ background: ACCESS_COLORS[access] }"></span>
                {{ $t(`agentProfiles.access.${access}`) }}
              </span>
              <span class="choice-desc">{{ $t(`agentProfiles.accessDesc.${access}`) }}</span>
            </span>
          </label>
        </div>
      </fieldset>

      <fieldset>
        <legend>{{ $t('agentProfiles.tools') }}</legend>
        <span class="hint">{{ $t('agentProfiles.toolsHint') }}</span>
        <label v-for="tool in PlatformTool.options" :key="tool" class="check tool">
          <input
            type="checkbox"
            :checked="selected.tools.includes(tool)"
            :disabled="tool === 'set_pull_request' && selected.access !== 'write'"
            @change="setTool(tool, ($event.target as HTMLInputElement).checked)"
          />
          <span>
            <code>{{ tool }}</code>
            <span class="hint block">{{ $t(`agentProfiles.toolDesc.${tool}`) }}</span>
          </span>
        </label>
        <label class="check tool">
          <input
            type="checkbox"
            :checked="selected.git"
            :disabled="selected.access !== 'write'"
            @change="patch({ git: ($event.target as HTMLInputElement).checked })"
          />
          <span>
            {{ $t('agentProfiles.git') }}
            <span class="hint block">{{ $t('agentProfiles.gitHint') }}</span>
          </span>
        </label>
      </fieldset>

      <div class="grid">
        <div class="field">
          <label for="profile-harness">{{ $t('agentProfiles.harness') }}</label>
          <select
            id="profile-harness"
            class="input"
            :value="selected.harness ?? ''"
            @change="
              patch({
                harness: (($event.target as HTMLSelectElement).value || undefined) as
                  HarnessId | undefined,
                model: '',
                effort: undefined,
              })
            "
          >
            <option value="">{{ $t('agentProfiles.firstHarness') }}</option>
            <option v-for="id in harnesses.options(selected.harness)" :key="id" :value="id">
              {{ AGENT_LABELS[id] }}
            </option>
          </select>
        </div>
        <div class="field">
          <label for="profile-model">{{ $t('models.model') }}</label>
          <input
            v-if="settings.models && !settings.hasModels(harness)"
            id="profile-model"
            class="input mono"
            :value="selected.model"
            :placeholder="$t('models.appDefaultLower')"
            @change="patch({ model: ($event.target as HTMLInputElement).value.trim() })"
          />
          <select
            v-else
            id="profile-model"
            class="input"
            :value="selected.model"
            @change="patch({ model: ($event.target as HTMLSelectElement).value })"
          >
            <option value="">{{ $t('models.appDefault') }}</option>
            <option
              v-for="model in settings.modelOptions(harness, selected.model)"
              :key="model.value"
              :value="model.value"
              :title="model.description"
            >
              {{ model.label }}
            </option>
          </select>
        </div>
        <div class="field">
          <label for="profile-effort">{{ $t('models.effort') }}</label>
          <EffortSelect
            id="profile-effort"
            :agent="harness"
            :model-value="selected.effort ?? ''"
            :default-label="$t('models.appDefault')"
            @update:model-value="(effort: Effort) => patch({ effort })"
          />
        </div>
      </div>

      <div class="field">
        <label for="profile-prompt">{{ $t('agentProfiles.prompt') }}</label>
        <textarea
          id="profile-prompt"
          class="input mono"
          rows="8"
          :value="promptShown"
          @input="setPrompt(($event.target as HTMLTextAreaElement).value)"
          @blur="promptDraft = undefined"
        ></textarea>
        <span class="hint">{{
          isBuiltinProfile(selected.id)
            ? $t('agentProfiles.promptBuiltinHint')
            : $t('agentProfiles.promptHint')
        }}</span>
      </div>

      <div class="usage">
        <span class="label">{{ $t('agentProfiles.usedBy') }}</span>
        <span v-if="!selectedUses.length" class="hint">{{ $t('agentProfiles.noUse') }}</span>
        <span v-for="(line, i) in selectedUses" :key="i" class="chip">{{ line }}</span>
      </div>
      <div class="remove">
        <button type="button" class="btn btn-danger btn-md" :disabled="!removable" @click="remove">
          <AppIcon name="trash" :size="16" :stroke-width="2" />
          {{ $t('agentProfiles.remove') }}
        </button>
        <span class="hint">{{
          isBuiltinProfile(selected.id)
            ? $t('agentProfiles.removeBuiltin')
            : selectedUses.length
              ? $t('agentProfiles.removeUsed')
              : $t('agentProfiles.removeFree')
        }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.profiles {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  align-items: flex-start;
}
.library {
  flex: 1 1 240px;
  max-width: 300px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.profile {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 11px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  text-align: left;
}
.profile:hover {
  border-color: var(--border-hover);
}
.profile[aria-pressed='true'] {
  border: 2px solid var(--accent);
  padding: 10px;
}
.avatar {
  flex: none;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--accent-soft);
  color: var(--accent-strong);
  font-weight: 700;
}
.profile-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.profile-name {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
}
.profile-access,
.profile-usage {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--muted);
}
.dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 3px;
  flex: none;
}
.editor {
  flex: 999 1 420px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 16px;
  border: 1px solid var(--border-soft);
  border-radius: 12px;
  background: var(--surface-subtle);
}
.editor-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.editor-head h3 {
  flex: 1;
  margin: 0;
  font-size: 16px;
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 12px;
}
.choices {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 8px;
}
.choice-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.tool {
  align-items: flex-start;
}
.hint {
  margin: 0;
  font-size: 12px;
  color: var(--subtle);
}
.hint.invalid {
  color: var(--danger);
}
.hint.block {
  display: block;
}
textarea {
  font-size: 12px;
  line-height: 1.5;
}
.usage {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.usage .label {
  font-weight: 500;
}
.remove {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--border-soft);
}
</style>
