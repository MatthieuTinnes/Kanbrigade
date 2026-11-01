<script setup lang="ts">
import type { AgentQuestion, AnswerQuestionBody } from '@kanbrigade/shared'
import { computed, ref } from 'vue'
import { useNow } from '@/composables/useNow'
import { timeAgo } from '@/lib/format'
import { useQuestionsStore } from '@/stores/questions'

const props = withDefaults(
  defineProps<{
    question: Pick<AgentQuestion, 'id' | 'question' | 'options' | 'multiSelect' | 'createdAt'>
    compact?: boolean
    /** Sends the answer elsewhere than to a run's question (chat agent). */
    send?: (body: AnswerQuestionBody) => Promise<unknown>
  }>(),
  { compact: false, send: undefined },
)
const emit = defineEmits<{ answered: [] }>()

const questions = useQuestionsStore()
const now = useNow()
const OTHER = '__other__'
const single = ref<string>(props.question.options.length ? '' : OTHER)
const multiple = ref<string[]>([])
const other = ref('')
const details = ref('')
const error = ref<string>()
const sending = ref(false)
const name = `q-${props.question.id}`

const wantsOther = computed(() =>
  props.question.multiSelect ? multiple.value.includes(OTHER) : single.value === OTHER,
)

const answer = computed(() => {
  if (props.question.multiSelect) {
    return multiple.value.map((v) => (v === OTHER ? other.value.trim() : v)).filter(Boolean)
  }
  return wantsOther.value ? other.value.trim() : single.value
})

const canSend = computed(() =>
  Array.isArray(answer.value) ? answer.value.length > 0 : answer.value.length > 0,
)

async function submit() {
  if (!canSend.value) return
  sending.value = true
  error.value = undefined
  try {
    const body = { answer: answer.value, details: details.value || undefined }
    await (props.send ? props.send(body) : questions.answer(props.question.id, body))
    emit('answered')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <form class="question-form" :class="{ compact }" @submit.prevent="submit">
    <div class="label">{{ $t('questionForm.label') }} · {{ timeAgo(question.createdAt, now) }}</div>
    <fieldset>
      <legend>{{ question.question }}</legend>
      <label v-for="option in question.options" :key="option.label" class="choice">
        <input
          v-if="question.multiSelect"
          v-model="multiple"
          type="checkbox"
          :name="name"
          :value="option.label"
        />
        <input v-else v-model="single" type="radio" :name="name" :value="option.label" />
        <span class="choice-text">
          <span class="choice-title">{{ option.label }}</span>
          <span v-if="option.description && !compact" class="choice-desc">{{
            option.description
          }}</span>
        </span>
      </label>
      <label class="choice">
        <input
          v-if="question.multiSelect"
          v-model="multiple"
          type="checkbox"
          :name="name"
          :value="OTHER"
        />
        <input v-else v-model="single" type="radio" :name="name" :value="OTHER" />
        <span class="choice-text"
          ><span class="choice-title">{{ $t('questionForm.other') }}</span></span
        >
      </label>
      <template v-if="wantsOther">
        <label :for="`${name}-other`" class="visually-hidden">{{ $t('questionForm.yours') }}</label>
        <input
          :id="`${name}-other`"
          v-model="other"
          class="input"
          :placeholder="$t('questionForm.yours')"
        />
      </template>
    </fieldset>
    <template v-if="!compact">
      <label :for="`${name}-details`" class="details-label">{{ $t('questionForm.details') }}</label>
      <textarea
        :id="`${name}-details`"
        v-model="details"
        class="input"
        rows="3"
        :placeholder="$t('questionForm.detailsPlaceholder')"
      ></textarea>
    </template>
    <p v-if="error" class="error-text">{{ error }}</p>
    <div class="actions">
      <button type="submit" class="btn btn-primary btn-lg" :disabled="sending || !canSend">
        {{ compact ? $t('questionForm.sendToAgent') : $t('questionForm.send') }}
      </button>
      <span v-if="!compact" class="hint">
        {{ $t('questionForm.resumeHint') }}
      </span>
    </div>
  </form>
</template>

<style scoped>
.question-form {
  background: var(--surface);
  border: 2px solid var(--accent);
  border-radius: 14px;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.question-form.compact {
  padding: 16px;
}
.label {
  font-size: 12px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--accent);
}
legend {
  margin-bottom: 12px;
  font-size: 19px;
  font-weight: 600;
  line-height: 1.35;
}
.compact legend {
  font-size: 17px;
}
.details-label {
  font-size: 14px;
  font-weight: 500;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
.compact .actions .btn {
  width: 100%;
}
.hint {
  font-size: 13px;
  color: var(--muted);
}
</style>
