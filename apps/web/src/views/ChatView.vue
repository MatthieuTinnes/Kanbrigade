<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import ChatPanel from '@/components/ChatPanel.vue'
import ConversationList from '@/components/ConversationList.vue'
import { useIsMobile } from '@/composables/useIsMobile'
import { useChatStore } from '@/stores/chat'
import { useProjectsStore } from '@/stores/projects'

/**
 * Chat page of every project: the history of all the conversations, and the one open, whatever
 * its project. `project` opens that project's conversation (with `?ticket=12`, that ticket
 * attached), `conversation` a given one.
 */
const props = defineProps<{ project?: string; conversation?: string }>()

const route = useRoute()
const chat = useChatStore()
const projects = useProjectsStore()
const isMobile = useIsMobile()
const panel = useTemplateRef<InstanceType<typeof ChatPanel>>('panel')

/** Project of the conversation shown, or of the one being drafted. */
const projectId = ref<string>()
/** Project the history shows, empty: every project. */
const scope = ref('')
const error = ref<string>()

/**
 * Mobile: the list of conversations, then the conversation picked, one screen at a time. A ticket
 * to discuss or a conversation asked for opens the conversation directly.
 */
const showList = ref(!route.query.ticket && !props.conversation)

const selectedId = computed(() => panel.value?.conversation?.id)

const known = (id: string | undefined) => (id && projects.byId(id) ? id : undefined)

/** The project the page opens on: the one asked for, else the one shown last, else the latest. */
function initialProject(): string | undefined {
  return (
    known(chat.conversations[props.conversation ?? '']?.projectId) ??
    known(props.project) ??
    known(chat.pageProjectId) ??
    known(chat.all.find((c) => projects.byId(c.projectId))?.projectId) ??
    projects.defaultProjectId
  )
}

async function init() {
  try {
    await Promise.all([projects.loaded ? undefined : projects.fetchAll(), chat.ensureAll()])
  } catch (e) {
    error.value = (e as Error).message
  }
  projectId.value = initialProject()
  if (props.conversation && chat.conversations[props.conversation]) {
    await nextTick()
    select(props.conversation)
  }
}
void init()

watch(projectId, (id) => {
  if (id) chat.pageProjectId = id
})

// A link to the page while it is open (sidebar, ticket): the conversation or project it names.
watch(
  () => props.conversation,
  (id) => id && chat.conversations[id] && select(id),
)
watch(
  () => [props.project, route.query.ticket],
  () => {
    const id = known(props.project)
    if (!id) return
    projectId.value = id
    if (route.query.ticket) showList.value = false
  },
)

function select(id: string) {
  const target = chat.conversations[id]
  if (!target) return
  projectId.value = target.projectId
  panel.value?.selectConversation(id)
  showList.value = false
}

/** A new conversation, in the project given, else the one shown. */
async function create(target?: string) {
  const id = target ?? projectId.value
  if (!id) return
  if (id !== projectId.value) {
    projectId.value = id
    // The panel leaves the draft when its project changes: drafted once it has.
    await nextTick()
  }
  panel.value?.newConversation()
  showList.value = false
}
</script>

<template>
  <div class="chat-page" :class="{ mobile: isMobile }">
    <ConversationList
      v-show="!isMobile || showList"
      v-model:scope="scope"
      class="history"
      :selected-id="selectedId"
      :mobile="isMobile"
      @select="select"
      @create="create"
    />
    <ChatPanel
      v-if="projectId"
      v-show="!isMobile || !showList"
      ref="panel"
      class="conversation"
      :project-id="projectId"
      variant="page"
      pick-project
      :show-back="isMobile"
      @update:project-id="projectId = $event"
      @back="showList = true"
    />
    <div v-else v-show="!isMobile || !showList" class="conversation empty">
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
      <template v-else-if="projects.loaded">
        <p>{{ $t('chat.noProject') }}</p>
        <RouterLink :to="{ name: 'project-new' }" class="btn btn-primary btn-md">
          {{ $t('sidebar.newProject') }}
        </RouterLink>
      </template>
    </div>
  </div>
</template>

<style scoped>
.chat-page {
  /* A fixed height, not a share of the content: the thread scrolls, the composer stays in view. */
  flex: none;
  display: flex;
  height: 100vh;
  min-height: 0;
}
.history {
  flex: 0 0 320px;
  /* Long titles are cut, they do not widen the column. */
  min-width: 0;
  border-right: 1px solid var(--border-soft);
}
.conversation {
  flex: 1;
  min-width: 0;
}
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 24px;
  color: var(--muted);
  text-align: center;
}
@media (max-width: 1000px) {
  .history {
    flex-basis: 280px;
  }
}
/* Mobile: one screen at a time, the bottom navigation stays visible. */
.chat-page.mobile {
  height: calc(100dvh - 64px - env(safe-area-inset-bottom));
}
.chat-page.mobile .history {
  flex: 1;
  border-right: 0;
}
</style>
