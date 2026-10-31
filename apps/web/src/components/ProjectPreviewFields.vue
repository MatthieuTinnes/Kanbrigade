<script setup lang="ts">
import { PreviewType, type ProjectPreview } from '@kanbrigade/shared'
import { computed } from 'vue'
import { PREVIEW_TYPE_LABELS } from '@/lib/labels'

/** How the tickets' app runs for a preview. Empty fields: the type's defaults, in grey. */
const model = defineModel<ProjectPreview>({ required: true })
defineProps<{ idPrefix: string }>()

const DEFAULTS: Record<PreviewType, { install: string; command: string }> = {
  auto: {
    install: 'Celle du type détecté',
    command: 'Celle du type détecté',
  },
  static: { install: '', command: '' },
  node: {
    install: 'pnpm install, yarn install ou npm install, selon le lockfile',
    command: 'pnpm run dev (sinon start ou serve)',
  },
  python: {
    install: 'Virtualenv, puis pip install -r requirements.txt',
    command: 'python manage.py runserver 127.0.0.1:$PORT, flask run ou uvicorn',
  },
  php: {
    install: 'composer install, s’il y a un composer.json',
    command: 'php -S 127.0.0.1:$PORT',
  },
  command: { install: 'Aucune', command: 'Requise, par exemple ./serve.sh --port $PORT' },
}

const placeholders = computed(() => DEFAULTS[model.value.type])
const isStatic = computed(() => model.value.type === 'static')

/** The port field: empty means 0, « the one Kanbrigade gives or the server prints ». */
const port = computed({
  get: () => (model.value.port ? String(model.value.port) : ''),
  set: (value: string) => {
    const number = Number.parseInt(value, 10)
    model.value.port = Number.isInteger(number) && number > 0 && number < 65536 ? number : 0
  },
})
</script>

<template>
  <div class="grid">
    <div class="field">
      <label :for="`${idPrefix}-preview-type`">Type d’application</label>
      <select :id="`${idPrefix}-preview-type`" v-model="model.type" class="input">
        <option v-for="type in PreviewType.options" :key="type" :value="type">
          {{ PREVIEW_TYPE_LABELS[type] }}
        </option>
      </select>
      <span v-if="model.type === 'auto'" class="hint">
        package.json : Node.js ; manage.py, requirements.txt ou pyproject.toml : Python ;
        composer.json ou index.php : PHP ; index.html : site statique.
      </span>
    </div>
    <div class="field">
      <label :for="`${idPrefix}-preview-root`">Dossier de l’application</label>
      <input
        :id="`${idPrefix}-preview-root`"
        v-model="model.root"
        class="input mono"
        type="text"
        placeholder="Racine du dépôt"
      />
    </div>
    <template v-if="!isStatic">
      <div class="field wide">
        <label :for="`${idPrefix}-preview-install`">Installation</label>
        <input
          :id="`${idPrefix}-preview-install`"
          v-model="model.install"
          class="input mono"
          type="text"
          :placeholder="placeholders.install"
        />
      </div>
      <div class="field wide">
        <label :for="`${idPrefix}-preview-command`">Commande de lancement</label>
        <input
          :id="`${idPrefix}-preview-command`"
          v-model="model.command"
          class="input mono"
          type="text"
          :placeholder="placeholders.command"
        />
      </div>
      <div class="field">
        <label :for="`${idPrefix}-preview-port`">Port</label>
        <input
          :id="`${idPrefix}-preview-port`"
          v-model="port"
          class="input mono"
          type="text"
          inputmode="numeric"
          placeholder="$PORT, ou l’adresse affichée par le serveur"
        />
      </div>
    </template>
    <p v-else class="hint wide">Kanbrigade sert lui-même les fichiers du dossier.</p>
  </div>
</template>

<style scoped>
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 16px;
}
.wide {
  grid-column: 1 / -1;
}
.hint {
  margin: 0;
  font-size: 12px;
  color: var(--subtle);
}
</style>
