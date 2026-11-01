<script setup lang="ts">
import { HARNESSES, HarnessId, type HarnessCheck } from '@kanbrigade/shared'
import { computed, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import TerminalLoginDialog from '@/components/TerminalLoginDialog.vue'
import ToolInstallList from '@/components/ToolInstallList.vue'
import { harnessLogin, useForgeCliInstalls } from '@/composables/useToolInstalls'
import { harnessDetails } from '@/lib/labels'
import { useForgeClisStore } from '@/stores/forgeClis'
import { useHarnessesStore } from '@/stores/harnesses'
import { useProjectsStore } from '@/stores/projects'
import { useSettingsStore } from '@/stores/settings'

/**
 * Première initialisation : choisir, installer et connecter un premier harnais,
 * puis `gh` ou `glab` pour que les agents ouvrent les PR.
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

/** Harnais déjà utilisés par des projets (installation d'avant les harnais à la demande). */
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

// L'installation se suit par les événements `harness.updated`.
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

const STEPS = [
  { key: 'choose', label: 'Harnais' },
  { key: 'install', label: 'Installation' },
  { key: 'connect', label: 'Connexion' },
  { key: 'forges', label: 'Forges' },
] as const
const stepIndex = computed(() =>
  step.value === 'done' ? STEPS.length : STEPS.findIndex((s) => s.key === step.value),
)
</script>

<template>
  <div class="onboarding">
    <div class="intro">
      <img src="/icon.svg" alt="" width="48" height="48" />
      <h1>Bienvenue dans Kanbrigade</h1>
      <p>
        Les agents de Kanbrigade travaillent avec un harnais de code : l’outil qui fait tourner le
        modèle, lit le dépôt et modifie les fichiers. Choisissez le premier ; vous pourrez en
        ajouter d’autres dans les réglages.
      </p>
    </div>

    <ol class="steps" aria-label="Étapes">
      <li
        v-for="(s, i) in STEPS"
        :key="s.key"
        :class="{ active: i === stepIndex, done: i < stepIndex }"
        :aria-current="i === stepIndex ? 'step' : undefined"
      >
        <span class="num">{{ i + 1 }}</span
        >{{ s.label }}
      </li>
    </ol>

    <section v-if="step === 'choose'" class="card panel" aria-labelledby="choose-title">
      <h2 id="choose-title">Quel harnais installer ?</h2>
      <p v-if="used.length" class="hint">
        Vos projets utilisent déjà
        {{ usedNames }} : leurs identifiants sont conservés dans le volume de données.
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
            <span class="hint">{{ HARNESSES[id].description }}</span>
            <span class="hint">{{ HARNESSES[id].login }}</span>
          </span>
        </label>
      </div>
      <div class="actions">
        <button type="button" class="btn btn-primary btn-lg" @click="install">
          Installer {{ info.name }}
        </button>
      </div>
    </section>

    <section v-else-if="step === 'install'" class="card panel" aria-live="polite">
      <h2>Installation de {{ info.name }}</h2>
      <template v-if="current?.status === 'error' || error">
        <p class="error-text" role="alert">{{ error ?? current?.error }}</p>
        <div class="actions">
          <button type="button" class="btn btn-primary" @click="install">Réessayer</button>
          <button type="button" class="btn" @click="step = 'choose'">
            Choisir un autre harnais
          </button>
        </div>
      </template>
      <template v-else>
        <p class="progress">
          <span class="spinner" aria-hidden="true"></span>Téléchargement des paquets npm…
        </p>
        <p class="hint">
          Quelques centaines de Mo, installés dans le volume de données : comptez une à deux
          minutes. Vous pouvez quitter cette page, l’installation continue sur le serveur.
        </p>
      </template>
    </section>

    <section v-else-if="step === 'connect'" class="card panel" aria-live="polite">
      <h2>Connexion de {{ info.name }}</h2>
      <p class="hint">
        {{ current ? `${info.name} ${harnessDetails(current)} est installé.` : '' }}
        {{ info.login }}
      </p>
      <p v-if="checking" class="progress">
        <span class="spinner" aria-hidden="true"></span>Vérification de la connexion…
      </p>
      <p v-else-if="check && !check.authenticated" class="error-text" role="alert">
        {{ check.error ?? 'Non connecté' }}
      </p>
      <div class="actions">
        <button
          type="button"
          class="btn btn-primary"
          :disabled="checking"
          @click="login?.open(harnessLogin(choice))"
        >
          Se connecter
        </button>
        <button type="button" class="btn" :disabled="checking" @click="verify">
          Vérifier à nouveau
        </button>
        <button type="button" class="btn btn-ghost" @click="finish">Continuer sans vérifier</button>
      </div>
    </section>

    <section v-else-if="step === 'forges'" class="card panel" aria-live="polite">
      <h2>GitHub et GitLab</h2>
      <p class="hint">
        L’agent dev ouvre les PR avec <code>gh</code> (GitHub) ou les MR avec <code>glab</code>
        (GitLab), et Kanbrigade suit leur CI avec le même compte. Installez et connectez celui de
        vos forges : il est téléchargé dans le volume de données, et sa connexion se fait dans un
        terminal. Vous pourrez y revenir dans les réglages.
      </p>
      <ToolInstallList v-bind="forgeCliInstalls" />
      <div class="actions">
        <button
          type="button"
          class="btn btn-lg"
          :class="forgeConnected ? 'btn-primary' : 'btn-ghost'"
          @click="step = 'done'"
        >
          {{ forgeConnected ? 'Continuer' : 'Plus tard' }}
        </button>
      </div>
    </section>

    <section v-else class="card panel">
      <h2>{{ info.name }} est prêt</h2>
      <p class="hint">
        {{
          check?.models.length
            ? `${check.models.length} modèles disponibles. Le modèle par défaut se règle par projet et par étape, ou dans les réglages.`
            : 'Le modèle par défaut se règle par projet et par étape, ou dans les réglages.'
        }}
      </p>
      <div class="actions">
        <button
          type="button"
          class="btn btn-primary btn-lg"
          @click="router.push({ name: projects.projects.length ? 'projects' : 'project-new' })"
        >
          {{ projects.projects.length ? 'Voir mes projets' : 'Créer un premier projet' }}
        </button>
        <RouterLink :to="{ name: 'settings', hash: '#harnesses' }" class="btn">
          Ajouter un autre harnais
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
