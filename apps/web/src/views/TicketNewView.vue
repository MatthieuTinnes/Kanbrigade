<script setup lang="ts">
import { attachmentKind, findColumn, type ColumnId } from '@kanbrigade/shared'
import { computed, onBeforeUnmount, ref, useTemplateRef } from 'vue'
import { useRouter } from 'vue-router'
import type { AttachmentItem } from '@/components/AttachmentList.vue'
import AttachmentList from '@/components/AttachmentList.vue'
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import StatusPill from '@/components/StatusPill.vue'
import { useAutoColumns, useWorkflow } from '@/composables/useWorkflow'
import { attachmentError, attachmentMarkdown, pastedImageName } from '@/lib/attachments'
import { roleName } from '@/lib/labels'
import { useProjectsStore } from '@/stores/projects'
import { useTicketsStore, type PendingAttachment } from '@/stores/tickets'

/** `status`: column picked up front (`?status=spec`), the entry column by default. */
const props = defineProps<{ projectId: string; status?: string }>()

const router = useRouter()
const projects = useProjectsStore()
const tickets = useTicketsStore()
const workflow = useWorkflow(() => props.projectId)
const autoColumns = useAutoColumns(() => props.projectId)
const editor = useTemplateRef<InstanceType<typeof MarkdownEditor>>('editor')

// The quick dialog hands over what was typed; read it once.
const draft = tickets.draft?.projectId === props.projectId ? tickets.draft : undefined
tickets.draft = undefined

const title = ref(draft?.title ?? '')
const body = ref(draft?.body ?? '')
const status = ref<ColumnId>(
  draft?.status ??
    (props.status && findColumn(workflow.value, props.status)
      ? props.status
      : workflow.value.entry),
)
const pending = ref<PendingAttachment[]>([])
const error = ref<string>()
const attachError = ref<string>()
const saving = ref(false)

const project = computed(() => projects.byId(props.projectId))
const autoRole = computed(() => autoColumns.value.find((c) => c.id === status.value)?.agent)
const items = computed<AttachmentItem[]>(() =>
  pending.value.map(({ file, previewUrl }) => ({
    name: file.name,
    kind: attachmentKind(file.name) ?? 'text',
    size: file.size,
    url: previewUrl,
  })),
)

/** Keeps the files in the browser until the ticket exists; returns the ones accepted. */
function add(files: File[]): PendingAttachment[] {
  attachError.value = files.map(attachmentError).find(Boolean)
  if (attachError.value) return []
  const added = files.map((file) => ({ file, previewUrl: URL.createObjectURL(file) }))
  pending.value.push(...added)
  return added
}

function remove(item: AttachmentItem) {
  URL.revokeObjectURL(item.url)
  pending.value = pending.value.filter((p) => p.previewUrl !== item.url)
}

/** Image pasted or file dropped in the editor: keep it, then link its local preview. */
function attachFromEditor(files: File[]) {
  const named = files.map((file) =>
    file.type.startsWith('image/')
      ? new File([file], pastedImageName(file), { type: file.type })
      : file,
  )
  const added = add(named)
  if (!added.length) return
  editor.value?.insertAtCursor(
    added.map((p) => attachmentMarkdown(p.file.name, p.previewUrl)).join('\n'),
  )
}

async function submit() {
  if (!title.value.trim() || saving.value) return
  saving.value = true
  error.value = undefined
  try {
    const ticket = await tickets.createWithAttachments(
      props.projectId,
      {
        title: title.value.trim(),
        body: editor.value?.currentValue() ?? body.value,
        status: status.value,
      },
      pending.value,
    )
    // `replace`: going back must not reopen the form.
    await router.replace({
      name: 'ticket',
      params: { projectId: props.projectId, ticketId: ticket.id },
    })
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    saving.value = false
  }
}

onBeforeUnmount(() => {
  for (const p of pending.value) URL.revokeObjectURL(p.previewUrl)
})
</script>

<template>
  <form v-if="project" class="ticket-new-page" @submit.prevent="submit">
    <header class="page-header">
      <nav :aria-label="$t('common.breadcrumb')" class="breadcrumb">
        <span class="scope scope-project">{{ $t('sidebar.project') }}</span>
        <RouterLink :to="{ name: 'board', params: { projectId } }">{{ project.name }}</RouterLink>
        <span aria-hidden="true">/</span>
        <RouterLink :to="{ name: 'board', params: { projectId } }">{{
          $t('nav.board')
        }}</RouterLink>
        <span aria-hidden="true">/</span>
        <span>{{ $t('newTicket.title') }}</span>
      </nav>
      <div class="row">
        <label for="tn-title" class="visually-hidden">{{ $t('newTicket.titleLabel') }}</label>
        <input
          id="tn-title"
          v-model="title"
          class="input title-input"
          :placeholder="$t('ticketNew.titlePlaceholder')"
          required
          autofocus
        />
        <StatusPill v-model="status" :workflow="workflow" />
      </div>
      <span v-if="autoRole" class="hint">
        {{ $t('newTicket.autoStart', { role: roleName(autoRole) }) }}
      </span>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    </header>

    <div class="page-body">
      <div class="page-main">
        <MarkdownEditor
          ref="editor"
          :model-value="body"
          :status="$t('ticketNew.draft')"
          :placeholder="$t('ticketNew.bodyPlaceholder')"
          @save="body = $event"
          @attach="attachFromEditor"
        />
        <AttachmentList :items="items" :error="attachError" @add="add" @remove="remove" />
        <div class="actions">
          <RouterLink :to="{ name: 'board', params: { projectId } }" class="btn">{{
            $t('common.cancel')
          }}</RouterLink>
          <button
            type="submit"
            class="btn btn-primary"
            :disabled="saving || !title.trim()"
            :aria-busy="saving"
          >
            {{ $t('newTicket.create') }}
          </button>
        </div>
      </div>
    </div>
  </form>
</template>

<style scoped>
.title-input {
  flex: 1 1 320px;
  min-width: 0;
  height: 44px;
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.015em;
}
.hint {
  font-size: 13px;
  color: var(--subtle);
}
.error-text {
  margin: 0;
}
.actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
}
</style>
