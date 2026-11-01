<script setup lang="ts">
import { HARNESSES, HarnessId, type HarnessCheck } from '@kanbrigade/shared'
import { computed, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import TerminalLoginDialog from '@/components/TerminalLoginDialog.vue'
import ToolInstallList from '@/components/ToolInstallList.vue'
import { harnessLogin, useForgeCliInstalls } from '@/composables/useToolInstalls'
import { t } from '@/i18n'
import { harnessDescription, harnessDetails, harnessLoginHint } from '@/lib/labels'
import { useForgeClisStore } from '@/stores/forgeClis'
import { useHarnessesStore } from '@/stores/harnesses'
import { useProjectsStore } from '@/stores/projects'
import { useSettingsStore } from '@/stores/settings'

/**
 * First setup: pick, install and log in a first harness,
 * then `gh` or `glab` so that the agents open the PRs.
 */
const router = useRouter()
const harnesses = useHarnessesStore()
const projects = useProjectsStore()
const settings = useSettingsStore()
const forgeClis = useForgeClisStore()
const forgeCliInstalls = useForgeCliInstalls()
const login = useTemplateRef<InstanceType<typeof TerminalLoginDialog>>('login')

const choice = ref<HarnessId>('claude')
const step = ref<'choose' | 'install' | 'connect' | 'forges' | 'done'>('choose')
const error = ref<string>()
const check = ref<HarnessCheck>()
const checking = ref(false)

const current = computed(() => harnesses.harnesses[choice.value])
const info = computed(() => HARNESSES[choice.value])

/** Harnesses already used by projects (installs from before on-demand harnesses). */
const used = computed(() => {
  const counts = new Map<HarnessId, number>()
  for (const p of projects.projects) {
    for (const id of Object.values(p.defaultAgents)) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([id]) => id)
})
const forgeConnected = computed(() =>
  Object.values(forgeClis.tokens).some((t) => t.cli === 'connected'),
)
const usedNames = computed(() => used.value.map((id) => HARNESSES[id].name).join(', '))
const installed = computed(() =>
  current.value
    ? t('onboarding.installed', { name: info.value.name, details: harnessDetails(current.value) })
    : '',
)

onMounted(async () => {
  await Promise.all([harnesses.load(), projects.loaded ? undefined : projects.fetchAll()])
  const pending = harnesses.list.find((h) => h.status === 'installing' || h.status === 'error')
  const ready = harnesses.ready[0]
  if (ready) {
    choice.value = ready
    step.value = 'connect'
    void verify()
  } else if (pending) {
    choice.value = pending.id
    step.value = 'install'
  } else if (used.value[0]) {
    choice.value = used.value[0]
  }
})

// The install is followed through the `harness.updated` events.
watch(
  () => current.value?.status,
  (status) => {
    if (step.value === 'install' && status === 'ready') {
      step.value = 'connect'
      void verify()
    }
  },
)

async function install() {
  error.value = undefined
  step.value = 'install'
  try {
    await harnesses.install(choice.value)
  } catch (e) {
    error.value = (e as Error).message
  }
}

async function verify() {
  checking.value = true
  try {
    check.value = await harnesses.check(choice.value, true)
    if (check.value.authenticated) await finish()
  } finally {
    checking.value = false
  }
}

async function finish() {
  step.value = 'forges'
  await settings.loadModels(true)
}

const STEPS = ['choose', 'install', 'connect', 'forges'] as const
const stepIndex = computed(() =>
  step.value === 'done' ? STEPS.length : STEPS.findIndex((s) => s === step.value),
)
</script>

<template>
  <div class="onboarding">
    <div class="intro">
      <img src="/icon.svg" alt="" width="48" height="48" />
      <h1>{{ $t('onboarding.welcome') }}</h1>
      <p>{{ $t('onboarding.intro') }}</p>
    </div>

    <ol class="steps" :aria-label="$t('onboarding.steps')">
      <li
        v-for="(s, i) in STEPS"
        :key="s"
        :class="{ active: i === stepIndex, done: i < stepIndex }"
        :aria-current="i === stepIndex ? 'step' : undefined"
      >
        <span class="num">{{ i + 1 }}</span
        >{{ $t(`onboarding.step.${s}`) }}
      </li>
    </ol>

    <section v-if="step === 'choose'" class="card panel" aria-labelledby="choose-title">
      <h2 id="choose-title">{{ $t('onboarding.chooseTitle') }}</h2>
      <p v-if="used.length" class="hint">
        {{ $t('onboarding.used', { names: usedNames }) }}
      </p>
      <div class="choices" role="radiogroup" aria-labelledby="choose-title">
        <label
          v-for="id in HarnessId.options"
          :key="id"
          class="choice"
          :class="{ selected: choice === id }"
        >
          <input v-model="choice" type="radio" name="harness" :value="id" class="visually-hidden" />
          <span class="avatar" aria-hidden="true">{{ HARNESSES[id].avatar }}</span>
          <span class="choice-text">
            <span class="choice-name">{{ HARNESSES[id].name }}</span>
            <span class="hint">{{ harnessDescription(id) }}</span>
            <span class="hint">{{ harnessLoginHint(id) }}</span>
          </span>
        </label>
      </div>
      <div class="actions">
        <button type="button" class="btn btn-primary btn-lg" @click="install">
          {{ $t('onboarding.install', { name: info.name }) }}
        </button>
      </div>
    </section>

    <section v-else-if="step === 'install'" class="card panel" aria-live="polite">
      <h2>{{ $t('onboarding.installing', { name: info.name }) }}</h2>
      <template v-if="current?.status === 'error' || error">
        <p class="error-text" role="alert">{{ error ?? current?.error }}</p>
        <div class="actions">
          <button type="button" class="btn btn-primary" @click="install">
            {{ $t('common.retry') }}
          </button>
          <button type="button" class="btn" @click="step = 'choose'">
            {{ $t('onboarding.chooseOther') }}
          </button>
        </div>
      </template>
      <template v-else>
        <p class="progress">
          <span class="spinner" aria-hidden="true"></span>{{ $t('onboarding.downloading') }}
        </p>
        <p class="hint">
          {{ $t('onboarding.installHint') }}
        </p>
      </template>
    </section>

    <section v-else-if="step === 'connect'" class="card panel" aria-live="polite">
      <h2>{{ $t('login.harnessTitle', { name: info.name }) }}</h2>
      <p class="hint">
        {{ current ? installed : '' }}
        {{ harnessLoginHint(choice) }}
      </p>
      <p v-if="checking" class="progress">
        <span class="spinner" aria-hidden="true"></span>{{ $t('onboarding.checking') }}
      </p>
      <p v-else-if="check && !check.authenticated" class="error-text" role="alert">
        {{ check.error ?? $t('login.notConnected') }}
      </p>
      <div class="actions">
        <button
          type="button"
          class="btn btn-primary"
          :disabled="checking"
          @click="login?.open(harnessLogin(choice))"
        >
          {{ $t('forgeClis.connect') }}
        </button>
        <button type="button" class="btn" :disabled="checking" @click="verify">
          {{ $t('onboarding.checkAgain') }}
        </button>
        <button type="button" class="btn btn-ghost" @click="finish">
          {{ $t('onboarding.skipCheck') }}
        </button>
      </div>
    </section>

    <section v-else-if="step === 'forges'" class="card panel" aria-live="polite">
      <h2>{{ $t('onboarding.forgesTitle') }}</h2>
      <i18n-t keypath="onboarding.forgesHint" tag="p" class="hint" scope="global">
        <template #gh><code>gh</code></template>
        <template #glab><code>glab</code></template>
      </i18n-t>
      <ToolInstallList v-bind="forgeCliInstalls" />
      <div class="actions">
        <button
          type="button"
          class="btn btn-lg"
          :class="forgeConnected ? 'btn-primary' : 'btn-ghost'"
          @click="step = 'done'"
        >
          {{ forgeConnected ? $t('onboarding.continue') : $t('onboarding.later') }}
        </button>
      </div>
    </section>

    <section v-else class="card panel">
      <h2>{{ $t('onboarding.ready', { name: info.name }) }}</h2>
      <p class="hint">
        <template v-if="check?.models.length">
          {{ $t('login.models', check.models.length) }}.
        </template>
        {{ $t('onboarding.modelHint') }}
      </p>
      <div class="actions">
        <button
          type="button"
          class="btn btn-primary btn-lg"
          @click="router.push({ name: projects.projects.length ? 'projects' : 'project-new' })"
        >
          {{ projects.projects.length ? $t('onboarding.myProjects') : $t('projects.createFirst') }}
        </button>
        <RouterLink :to="{ name: 'settings', hash: '#harnesses' }" class="btn">
          {{ $t('onboarding.addHarness') }}
        </RouterLink>
      </div>
    </section>

    <TerminalLoginDialog ref="login" @connected="finish" />
  </div>
</template>

<style scoped>
.onboarding {
  width: min(760px, 100%);
  margin: 0 auto;
  padding: 48px 16px;
  display: flex;
  flex-direction: column;
  gap: 24px;
}
.intro {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.intro h1 {
  margin: 8px 0 0;
  font-size: 28px;
  letter-spacing: -0.015em;
}
.intro p {
  margin: 0;
  color: var(--muted);
}
.steps {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 24px;
  margin: 0;
  padding: 0;
  list-style: none;
  color: var(--subtle);
  font-size: 14px;
}
.steps li {
  display: flex;
  align-items: center;
  gap: 8px;
}
.steps .num {
  display: inline-grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 1px solid var(--border);
  font-size: 12px;
  font-weight: 600;
}
.steps li.active {
  color: var(--text);
  font-weight: 600;
}
.steps li.active .num {
  background: var(--accent);
  border-color: var(--accent);
  color: white;
}
.steps li.done .num {
  background: var(--ok-soft);
  border-color: transparent;
  color: var(--ok-text);
}
.panel {
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.panel h2 {
  margin: 0;
  font-size: 18px;
}
.hint {
  margin: 0;
  font-size: 13px;
  color: var(--subtle);
}
.choices {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 12px;
}
.choice {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: 10px;
  cursor: pointer;
}
.choice:hover {
  background: var(--surface);
}
.choice.selected {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent);
}
.choice:has(input:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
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
.choice-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.choice-name {
  font-weight: 600;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}
.progress {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
}
.spinner {
  width: 16px;
  height: 16px;
  border: 2px solid var(--border);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .spinner {
    animation-duration: 3s;
  }
}
</style>
