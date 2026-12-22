<script setup lang="ts">
import { computed, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import { entryLabel } from '@/lib/automations'

/** A list of names, typed one at a time: Enter or a comma adds one. */
const props = defineProps<{ id: string; suggest?: string; describedby?: string }>()
const model = defineModel<string[]>({ required: true })

const text = ref('')
const suggested = computed(() => props.suggest && !model.value.includes(props.suggest))

function add(names: string[]) {
  const wanted = names.map((name) => name.trim()).filter(Boolean)
  if (wanted.length) model.value = [...new Set([...model.value, ...wanted])]
}
function commit() {
  add(text.value.split(','))
  text.value = ''
}
function onInput() {
  if (text.value.includes(',')) commit()
}
function onKey(event: KeyboardEvent) {
  if (event.key === 'Enter' && text.value.trim()) {
    // Not the form.
    event.preventDefault()
    commit()
  } else if (event.key === 'Backspace' && !text.value) {
    model.value = model.value.slice(0, -1)
  }
}
const remove = (name: string) => (model.value = model.value.filter((n) => n !== name))
</script>

<template>
  <div class="tags input">
    <span v-for="name in model" :key="name" class="chip">
      {{ entryLabel(name) }}
      <button
        type="button"
        :aria-label="$t('automations.form.removeEntry', { name: entryLabel(name) })"
        @click="remove(name)"
      >
        <AppIcon name="close" :size="12" />
      </button>
    </span>
    <input
      :id="id"
      v-model="text"
      :aria-describedby="describedby"
      autocapitalize="off"
      autocomplete="off"
      spellcheck="false"
      @input="onInput"
      @keydown="onKey"
      @blur="commit"
    />
    <button v-if="suggested" type="button" class="chip chip-outline add" @click="add([suggest!])">
      <AppIcon name="plus" :size="12" />{{ entryLabel(suggest!) }}
    </button>
  </div>
</template>

<style scoped>
.tags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  height: auto;
  min-height: 40px;
  padding: 5px 8px;
}
.tags:focus-within {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.tags input {
  flex: 1 1 90px;
  min-width: 90px;
  height: 28px;
  padding: 0 4px;
  border: 0;
  background: transparent;
  outline: none;
}
.chip button {
  display: inline-flex;
  padding: 2px;
  border: 0;
  background: transparent;
  color: inherit;
}
.add {
  cursor: pointer;
}
</style>
