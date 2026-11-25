<script setup lang="ts">
import type { ForgeRepository } from '@kanbrigade/shared'
import { computed, onMounted, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import { api } from '@/api/client'
import { timeAgo } from '@/lib/format'
import { t } from '@/i18n'
import { errorText } from '@/lib/errors'

/** Searchable dropdown of the repositories of the connected forges. */
const emit = defineEmits<{ select: [repo: ForgeRepository] }>()

const FORGE_LABELS = { github: 'GitHub', gitlab: 'GitLab' }
/** Options shown at most: the search narrows down the rest. */
const MAX_OPTIONS = 50

const repos = ref<ForgeRepository[]>([])
const errors = ref<string[]>([])
const loading = ref(true)
const query = ref('')
const open = ref(false)
const active = ref(0)

onMounted(async () => {
  try {
    const result = await api.forgeRepositories()
    repos.value = result.repositories
    errors.value = result.errors.map((e) =>
      t('repoPicker.forgeError', { forge: FORGE_LABELS[e.forge], error: errorText(e.error) }),
    )
  } catch (e) {
    errors.value = [(e as Error).message]
  } finally {
    loading.value = false
  }
})

const matches = computed(() => {
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean)
  return repos.value
    .filter((r) => {
      const text = `${r.fullName} ${r.description ?? ''}`.toLowerCase()
      return words.every((w) => text.includes(w))
    })
    .slice(0, MAX_OPTIONS)
})

/** No connected forge: the list is empty without an error. */
const noForge = computed(() => !loading.value && !repos.value.length && !errors.value.length)

function show() {
  open.value = true
  active.value = 0
}

function move(step: number) {
  if (!open.value) return show()
  const count = matches.value.length
  if (count) active.value = (active.value + step + count) % count
}

/** Enter picks the active option, without submitting the form while the list is open. */
function onEnter(event: KeyboardEvent) {
  if (!open.value) return
  event.preventDefault()
  choose(matches.value[active.value])
}

function choose(repo: ForgeRepository | undefined) {
  if (!repo || repo.projectId) return
  query.value = repo.fullName
  open.value = false
  emit('select', repo)
}
</script>

<template>
  <div class="field">
    <label for="repo-search">{{ $t('repoPicker.label') }}</label>
    <div class="picker" @keydown.esc="open = false">
      <AppIcon name="search" :size="16" class="search-icon" />
      <input
        id="repo-search"
        v-model="query"
        class="input"
        type="text"
        role="combobox"
        autocomplete="off"
        aria-autocomplete="list"
        aria-controls="repo-options"
        :aria-expanded="open"
        :aria-activedescendant="open && matches[active] ? `repo-option-${active}` : undefined"
        :disabled="noForge"
        :placeholder="loading ? $t('repoPicker.loading') : $t('repoPicker.search')"
        @focus="show"
        @click="open = true"
        @input="show"
        @blur="open = false"
        @keydown.down.prevent="move(1)"
        @keydown.up.prevent="move(-1)"
        @keydown.enter="onEnter"
      />
      <ul v-if="open" id="repo-options" role="listbox" class="options card">
        <li
          v-for="(repo, i) in matches"
          :id="`repo-option-${i}`"
          :key="`${repo.forge}:${repo.fullName}`"
          role="option"
          :aria-selected="i === active"
          :aria-disabled="Boolean(repo.projectId)"
          @mousedown.prevent="choose(repo)"
          @mousemove="active = i"
        >
          <span class="repo-name mono">{{ repo.fullName }}</span>
          <span class="meta">
            {{ FORGE_LABELS[repo.forge] }}
            <template v-if="repo.private"> · {{ $t('repoPicker.private') }}</template>
            <template v-if="repo.projectId"> · {{ $t('repoPicker.added') }}</template>
            <template v-else-if="repo.updatedAt"> · {{ timeAgo(repo.updatedAt) }}</template>
          </span>
          <span v-if="repo.description" class="description">{{ repo.description }}</span>
        </li>
        <li v-if="loading" class="empty">{{ $t('repoPicker.loading') }}</li>
        <li v-else-if="!matches.length" class="empty">{{ $t('repoPicker.noMatch') }}</li>
      </ul>
    </div>
    <i18n-t v-if="noForge" keypath="repoPicker.noForge" tag="span" class="hint" scope="global">
      <template #settings>
        <RouterLink :to="{ name: 'settings' }">{{ $t('repoPicker.settingsLink') }}</RouterLink>
      </template>
    </i18n-t>
    <span v-for="error in errors" :key="error" class="hint error-text">{{ error }}</span>
  </div>
</template>

<style scoped>
.picker {
  position: relative;
}
.picker .input {
  width: 100%;
  padding-left: 36px;
}
.search-icon {
  position: absolute;
  left: 12px;
  top: 12px;
  color: var(--subtle);
  pointer-events: none;
}
.options {
  position: absolute;
  z-index: 20;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  max-height: 320px;
  overflow-y: auto;
  margin: 0;
  padding: 6px;
  list-style: none;
  box-shadow: 0 8px 24px var(--shadow);
}
[role='option'] {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 10px;
  padding: 8px 10px;
  border-radius: 6px;
  cursor: pointer;
}
[role='option'][aria-selected='true'] {
  background: var(--chip);
}
[role='option'][aria-disabled='true'] {
  cursor: default;
  opacity: 0.6;
}
.repo-name {
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  overflow-wrap: anywhere;
}
.meta {
  font-size: 12px;
  color: var(--subtle);
}
.description {
  flex-basis: 100%;
  font-size: 12px;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.empty {
  padding: 10px;
  font-size: 13px;
  color: var(--subtle);
}
</style>
