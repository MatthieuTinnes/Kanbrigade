<script setup lang="ts">
import type { ProjectSummary } from '@kanbrigade/shared'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, type RouteLocationRaw } from 'vue-router'
import AppIcon, { type IconName } from './AppIcon.vue'
import ProjectBadge from './ProjectBadge.vue'
import { t } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { useAutomationsStore } from '@/stores/automations'
import { useChatStore } from '@/stores/chat'
import { useProjectsStore } from '@/stores/projects'
import { useQuestionsStore } from '@/stores/questions'
import { useRunsStore } from '@/stores/runs'

const STORAGE_KEY = 'kanbrigade.sidebar'

const route = useRoute()
const auth = useAuthStore()
const projects = useProjectsStore()
const questions = useQuestionsStore()
const runs = useRunsStore()
const chat = useChatStore()
const automations = useAutomationsStore()

// ── Collapsed: icons only, remembered in this browser ──

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'collapsed'
  } catch {
    return false
  }
}

const collapsed = ref(readCollapsed())

watch(collapsed, (value) => {
  try {
    localStorage.setItem(STORAGE_KEY, value ? 'collapsed' : 'expanded')
  } catch {
    // Storage unavailable (private browsing): do without.
  }
})

function toggle() {
  collapsed.value = !collapsed.value
  switcherOpen.value = false
}

/** "[" shortcut, except while typing. */
function onKeydown(event: KeyboardEvent) {
  if (event.key !== '[' || event.ctrlKey || event.metaKey || event.altKey) return
  const target = event.target as HTMLElement | null
  if (target?.closest('input, textarea, select, [contenteditable]')) return
  event.preventDefault()
  toggle()
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))

// ── Current project: the page's, else the last one opened ──

const current = computed(() => {
  const id = route.params.projectId
  return projects.byId(typeof id === 'string' ? id : projects.defaultProjectId)
})

const switcherOpen = ref(false)
watch(
  () => route.fullPath,
  () => (switcherOpen.value = false),
)

function openSwitcher() {
  collapsed.value = false
  switcherOpen.value = true
}

/** Pages that every project has: switching project stays on them. */
const SHARED_PAGES = ['project-settings', 'automations']

/** Switching project keeps the page if it can, else shows the board. */
function switchTarget(p: ProjectSummary): RouteLocationRaw {
  const page = String(route.name)
  const name = SHARED_PAGES.includes(page) ? page : 'board'
  return { name, params: { projectId: p.id } }
}

const FORGE_LABELS = { github: 'github', gitlab: 'gitlab', other: 'git' }

/** Conversations to get back to from anywhere: those waiting for an answer, then answering. */
const LIVE_SHOWN = 3
const liveConversations = computed(() =>
  [...chat.waiting, ...chat.running].filter((c) => projects.byId(c.projectId)).slice(0, LIVE_SHOWN),
)

// ── Links, grouped by scope ──

interface NavLink {
  id?: 'chat'
  to: RouteLocationRaw
  label: string
  /** Full accessible name, with the counters; tooltip of the collapsed menu. */
  title: string
  icon: IconName
  active: boolean
  count?: number
  badge?: number
  live?: number
}

interface NavGroup {
  id: 'project' | 'all' | 'app'
  title: string
  links: NavLink[]
}

const AUTOMATION_PAGES = ['automations', 'automation-new', 'automation', 'execution']

const groups = computed<NavGroup[]>(() => {
  const p = current.value
  const name = route.name
  const waiting = p ? automations.waiting(p.id).length : 0
  const working = p ? automations.active(p.id).length : 0
  const allWaiting = automations.allWaiting.length
  const allWorking = automations.allActive.length
  const projectLinks: NavLink[] = p
    ? [
        {
          to: { name: 'board', params: { projectId: p.id } },
          label: t('nav.board'),
          title: `${t('nav.board')}, ${t('common.tickets', p.ticketCount)}`,
          icon: 'board',
          active: name === 'board' || name === 'ticket',
          count: p.ticketCount,
        },
        {
          to: { name: 'automations', params: { projectId: p.id } },
          label: t('nav.automations'),
          title: waiting
            ? t('sidebar.automationsWaiting', { n: waiting })
            : working
              ? t('sidebar.automationsActive', { n: working })
              : t('nav.automations'),
          icon: 'bolt',
          active: AUTOMATION_PAGES.includes(String(name)),
          badge: waiting,
          live: working,
        },
        {
          to: { name: 'project-settings', params: { projectId: p.id } },
          label: t('sidebar.projectSettings'),
          title: t('sidebar.projectSettingsTitle'),
          icon: 'settings',
          active: name === 'project-settings',
        },
      ]
    : [
        {
          to: { name: 'project-new' },
          label: t('sidebar.newProject'),
          title: t('sidebar.newProject'),
          icon: 'plus',
          active: name === 'project-new',
        },
      ]
  return [
    { id: 'project', title: t('sidebar.project'), links: projectLinks },
    {
      id: 'all',
      title: t('sidebar.allProjects'),
      links: [
        {
          id: 'chat',
          to: { name: 'chat' },
          label: t('sidebar.chats'),
          title: chat.waiting.length
            ? t('nav.chatWaiting', { n: chat.waiting.length })
            : chat.running.length
              ? t('sidebar.chatsRunning', { n: chat.running.length })
              : t('sidebar.chats'),
          icon: 'chat',
          active: name === 'chat',
          badge: chat.waiting.length,
          live: chat.running.length,
        },
        {
          to: { name: 'questions' },
          label: t('nav.questions'),
          title: questions.count
            ? t('nav.questionsPending', { n: questions.count })
            : t('nav.questions'),
          icon: 'question',
          active: name === 'questions',
          badge: questions.count,
        },
        {
          to: { name: 'runs' },
          label: t('nav.runs'),
          title: runs.activeCount
            ? t('sidebar.runsActive', { n: runs.activeCount })
            : t('nav.runs'),
          icon: 'runs',
          active: name === 'runs' || name === 'run',
          live: runs.activeCount,
        },
        {
          to: { name: 'automations-overview' },
          label: t('nav.automations'),
          title: allWaiting
            ? t('sidebar.allAutomationsWaiting', { n: allWaiting })
            : allWorking
              ? t('sidebar.allAutomationsActive', { n: allWorking })
              : t('sidebar.allAutomations'),
          icon: 'bolt',
          active: name === 'automations-overview',
          badge: allWaiting,
          live: allWorking,
        },
        {
          to: { name: 'usage' },
          label: t('nav.usage'),
          title: t('sidebar.usageTitle'),
          icon: 'chart',
          active: name === 'usage',
        },
        {
          to: { name: 'projects' },
          label: t('nav.projects'),
          title: `${t('nav.projects')}, ${projects.projects.length}`,
          icon: 'folder',
          active: name === 'projects' || (name === 'project-new' && !!p),
          count: projects.projects.length,
        },
      ],
    },
    {
      id: 'app',
      title: t('sidebar.app'),
      links: [
        {
          to: { name: 'settings' },
          label: t('nav.settings'),
          title: t('sidebar.appSettings'),
          icon: 'gear',
          active: name === 'settings',
        },
        // The users of the multi-user mode: the administrators only.
        ...(auth.isAdmin && auth.multiUser
          ? [
              {
                to: { name: 'users' },
                label: t('nav.users'),
                title: t('sidebar.usersTitle'),
                icon: 'users' as const,
                active: name === 'users',
              },
            ]
          : []),
        // Every user's projects and the server's disk: the administrators only.
        ...(auth.isAdmin
          ? [
              {
                to: { name: 'system' },
                label: t('nav.system'),
                title: t('sidebar.systemTitle'),
                icon: 'server' as const,
                active: name === 'system',
              },
            ]
          : []),
      ],
    },
  ]
})
</script>

<template>
  <aside class="sidebar" :class="{ collapsed }">
    <nav :aria-label="$t('sidebar.mainNav')" class="inner" @keydown.esc="switcherOpen = false">
      <RouterLink :to="{ name: 'home' }" class="brand" aria-label="Kanbrigade">
        <img class="logo" src="/icon.svg" alt="" />
        <span v-if="!collapsed" class="brand-name" aria-hidden="true">Kanbrigade</span>
      </RouterLink>

      <div v-for="group in groups" :key="group.id" class="group" :class="group.id">
        <p v-if="!collapsed" class="group-title">{{ group.title }}</p>

        <template v-if="group.id === 'project' && current">
          <button
            v-if="collapsed"
            type="button"
            class="switcher-mini"
            :aria-label="$t('sidebar.switchLabel', { name: current.name })"
            :title="`${current.name} · ${$t('sidebar.switch')}`"
            @click="openSwitcher"
          >
            <span class="avatar" aria-hidden="true">{{ current.name.charAt(0) }}</span>
          </button>
          <button
            v-else
            type="button"
            class="switcher"
            aria-haspopup="true"
            :aria-expanded="switcherOpen"
            @click="switcherOpen = !switcherOpen"
          >
            <span class="avatar" aria-hidden="true">{{ current.name.charAt(0) }}</span>
            <span class="switcher-text">
              <span class="switcher-name">{{ current.name }}</span>
              <span class="mono switcher-meta">
                {{ FORGE_LABELS[current.forge]
                }}{{ current.defaultBranch ? ` · ${current.defaultBranch}` : '' }}
              </span>
            </span>
            <AppIcon name="chevrons" :size="16" :stroke-width="2" />
          </button>
          <div v-if="switcherOpen && !collapsed" class="switcher-menu">
            <RouterLink
              v-for="p in projects.projects"
              :key="p.id"
              :to="switchTarget(p)"
              :aria-current="p.id === current.id ? 'true' : undefined"
            >
              <span class="ellipsis">{{ p.name }}</span>
              <span class="switcher-count">{{ $t('common.tickets', p.ticketCount) }}</span>
            </RouterLink>
            <RouterLink :to="{ name: 'project-new' }" class="switcher-new">
              <AppIcon name="plus" :size="16" :stroke-width="2" />
              {{ $t('sidebar.newProject') }}
            </RouterLink>
          </div>
        </template>

        <template v-for="link in group.links" :key="link.label">
          <RouterLink
            :to="link.to"
            class="link"
            :class="{ active: link.active }"
            :aria-current="link.active ? 'page' : undefined"
            :aria-label="link.title"
            :title="collapsed ? link.title : undefined"
          >
            <AppIcon :name="link.icon" :size="20" />
            <template v-if="!collapsed">
              <span class="link-label" aria-hidden="true">{{ link.label }}</span>
              <span v-if="link.badge" class="badge" aria-hidden="true">{{ link.badge }}</span>
              <span v-else-if="link.live" class="live" aria-hidden="true">
                <span class="live-dot"></span>{{ $t('sidebar.running', { n: link.live }) }}
              </span>
              <span v-else-if="link.count !== undefined" class="count" aria-hidden="true">
                {{ link.count }}
              </span>
            </template>
            <template v-else>
              <span v-if="link.badge" class="badge" aria-hidden="true">{{ link.badge }}</span>
              <span v-else-if="link.live" class="live-dot" aria-hidden="true"></span>
            </template>
          </RouterLink>
          <ul
            v-if="link.id === 'chat' && !collapsed && liveConversations.length"
            class="sublinks"
            :aria-label="$t('sidebar.liveChats')"
          >
            <li v-for="c in liveConversations" :key="c.id">
              <RouterLink
                :to="{ name: 'chat', query: { conversation: c.id } }"
                class="sublink"
                :title="c.title"
              >
                <ProjectBadge :project-id="c.projectId" :size="16" />
                <span class="ellipsis sublink-title">{{ c.title }}</span>
                <span
                  class="status-dot"
                  :class="c.status"
                  role="img"
                  :aria-label="
                    c.status === 'waiting_input'
                      ? $t('chat.history.waiting')
                      : $t('chat.history.answering')
                  "
                ></span>
              </RouterLink>
            </li>
          </ul>
        </template>
      </div>

      <button
        type="button"
        class="link toggle"
        :aria-expanded="!collapsed"
        :aria-label="collapsed ? $t('sidebar.expand') : undefined"
        :title="`${collapsed ? $t('sidebar.expand') : $t('sidebar.collapse')} ( [ )`"
        @click="toggle"
      >
        <AppIcon :name="collapsed ? 'panel-expand' : 'panel-collapse'" :size="20" />
        <template v-if="!collapsed">
          <span class="link-label">{{ $t('sidebar.collapse') }}</span>
          <kbd aria-hidden="true">[</kbd>
        </template>
      </button>
    </nav>
  </aside>
</template>

<style scoped>
.sidebar {
  flex: 0 0 248px;
  /* Without it the min-content width of a long conversation title widens the rail. */
  min-width: 0;
  background: var(--rail);
  color: var(--rail-icon);
  transition: flex-basis 0.15s;
}
.sidebar.collapsed {
  flex-basis: 68px;
}
.inner {
  position: sticky;
  top: 0;
  height: 100vh;
  overflow-y: auto;
  padding: 14px 12px 12px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.collapsed .inner {
  align-items: center;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 44px;
  padding: 0 6px;
  margin-bottom: 14px;
  color: #fff;
  text-decoration: none;
}
.brand:hover {
  color: #fff;
}
.collapsed .brand {
  width: 44px;
  padding: 0;
  justify-content: center;
}
.logo {
  flex: 0 0 32px;
  width: 32px;
  height: 32px;
  display: block;
}
.brand-name {
  font-weight: 700;
  font-size: 16px;
  letter-spacing: -0.01em;
}

/* ── Groups ── */
.group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.group + .group {
  margin-top: 18px;
}
.group.app {
  margin-top: auto;
  padding-top: 18px;
}
.collapsed .group {
  align-items: center;
}
.collapsed .group + .group {
  margin-top: 10px;
}
.collapsed .group.app {
  margin-top: auto;
}
/* Collapsed, a line replaces the group title. */
.collapsed .group + .group::before {
  content: '';
  width: 28px;
  height: 1px;
  margin-bottom: 10px;
  background: var(--rail-border);
}
.group-title {
  margin: 0 0 6px;
  padding: 0 10px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--rail-muted);
}

/* ── Project picker ── */
.avatar {
  flex: 0 0 32px;
  height: 32px;
  border-radius: 8px;
  background: var(--accent-soft);
  color: var(--accent-strong);
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 14px;
  text-transform: uppercase;
}
.switcher {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 52px;
  padding: 8px 10px;
  margin-bottom: 6px;
  border: 1px solid var(--rail-border);
  border-radius: 10px;
  background: var(--rail-surface);
  color: #fff;
  text-align: left;
}
.switcher:hover,
.switcher-mini:hover {
  background: var(--rail-active);
}
.switcher-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.switcher-name {
  font-size: 14px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.switcher-meta {
  font-size: 11px;
  color: var(--rail-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.switcher-mini {
  width: 44px;
  height: 44px;
  margin-bottom: 4px;
  padding: 0;
  border: 1px solid var(--rail-border);
  border-radius: 10px;
  background: var(--rail-surface);
  display: flex;
  align-items: center;
  justify-content: center;
}
.switcher-mini .avatar {
  flex-basis: 30px;
  height: 30px;
  border-radius: 7px;
}
.switcher-menu {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px;
  margin-bottom: 8px;
  border: 1px solid var(--rail-border);
  border-radius: 10px;
  background: var(--rail-surface);
}
.switcher-menu a {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 40px;
  padding: 0 10px;
  border-radius: 6px;
  color: var(--rail-link);
  font-weight: 500;
  text-decoration: none;
}
.switcher-menu a:hover,
.switcher-menu a[aria-current='true'] {
  background: var(--rail-active);
  color: #fff;
}
.ellipsis {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.switcher-count {
  flex: 0 0 auto;
  font-size: 12px;
  font-weight: 400;
  color: var(--rail-muted);
}
.switcher-menu .switcher-new {
  justify-content: flex-start;
  margin-top: 4px;
  border-top: 1px solid var(--rail-border);
  border-radius: 0 0 6px 6px;
  color: var(--rail-accent-text);
}

/* ── Links ── */
.link {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  height: 40px;
  padding: 0 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--rail-icon);
  font-weight: 500;
  text-align: left;
  text-decoration: none;
}
.link:hover,
.link.active {
  background: var(--rail-active);
  color: #fff;
}
.link.active {
  font-weight: 600;
}
.collapsed .link {
  width: 44px;
  height: 44px;
  padding: 0;
  justify-content: center;
  border-radius: 10px;
}
.link-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.count {
  font-size: 12px;
  font-weight: 400;
  color: var(--rail-muted);
}
.badge {
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 10px;
  background: var(--accent);
  color: var(--on-accent);
  font-size: 11px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
}
.collapsed .badge {
  position: absolute;
  top: 3px;
  right: 2px;
  min-width: 18px;
  height: 18px;
  padding: 0 4px;
  border-radius: 9px;
}
.live {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 400;
  color: var(--rail-live-text);
}
.live-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--rail-live);
}
.collapsed .live-dot {
  position: absolute;
  top: 7px;
  right: 7px;
  width: 9px;
  height: 9px;
  border: 2px solid var(--rail);
  box-sizing: content-box;
}

.toggle {
  flex: 0 0 auto;
  height: 44px;
  margin-top: 10px;
}
.toggle::before {
  content: '';
  position: absolute;
  top: -6px;
  left: 0;
  right: 0;
  height: 1px;
  background: var(--rail-active);
}
.collapsed .toggle::before {
  left: 8px;
  right: 8px;
}
.sublinks {
  display: flex;
  flex-direction: column;
  gap: 1px;
  margin: 2px 0 4px 20px;
  padding: 0 0 0 12px;
  border-left: 1px solid var(--rail-border);
  list-style: none;
}
.sublink {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 8px;
  border-radius: 6px;
  color: var(--rail-link);
  font-size: 13px;
  text-decoration: none;
}
.sublink:hover {
  background: var(--rail-active);
  color: #fff;
}
.sublink-title {
  flex: 1;
  min-width: 0;
}
.sublink :deep(.project-badge),
.sublink .status-dot {
  flex-shrink: 0;
}
/* The project's badge keeps its light tint on the dark rail. */
.sublink :deep(.project-badge) {
  --project-soft: color-mix(in srgb, var(--project) 22%, #fff);
  --project-text: color-mix(in srgb, var(--project) 55%, #16181d);
}
kbd {
  padding: 1px 6px;
  border: 1px solid var(--rail-border);
  border-radius: 4px;
  font-family: var(--mono);
  font-size: 11px;
  color: var(--rail-muted);
}

@media (prefers-reduced-motion: reduce) {
  .sidebar {
    transition: none;
  }
}
</style>
