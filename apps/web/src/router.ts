import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from './stores/auth'
import { useHarnessesStore } from './stores/harnesses'
import { useProjectsStore } from './stores/projects'

declare module 'vue-router' {
  interface RouteMeta {
    /** Full-screen page, without the application navigation. */
    bare?: boolean
  }
}

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'home',
      // The board of the last opened project, or the project list.
      beforeEnter: async () => {
        const projects = useProjectsStore()
        if (!projects.loaded) await projects.fetchAll().catch(() => undefined)
        const id = projects.defaultProjectId
        return id ? { name: 'board', params: { projectId: id } } : { name: 'project-new' }
      },
      component: () => import('./views/ProjectsView.vue'),
    },
    {
      path: '/p/:projectId',
      name: 'board',
      component: () => import('./views/BoardView.vue'),
      props: true,
    },
    {
      path: '/p/:projectId/automations',
      name: 'automations',
      component: () => import('./views/AutomationsView.vue'),
      props: true,
    },
    {
      path: '/p/:projectId/automations/new',
      name: 'automation-new',
      component: () => import('./views/AutomationFormView.vue'),
      props: ({ params, query }) => ({
        projectId: String(params.projectId),
        template: typeof query.template === 'string' ? query.template : undefined,
        from: typeof query.from === 'string' ? query.from : undefined,
      }),
    },
    {
      path: '/p/:projectId/automations/rules/:automationId',
      name: 'automation',
      component: () => import('./views/AutomationFormView.vue'),
      props: true,
    },
    {
      path: '/p/:projectId/automations/executions/:executionId',
      name: 'execution',
      component: () => import('./views/ExecutionView.vue'),
      props: true,
    },
    {
      path: '/p/:projectId/settings',
      name: 'project-settings',
      component: () => import('./views/ProjectSettingsView.vue'),
      props: true,
    },
    // Before `ticket`, so that `new` is not read as a ticket id.
    {
      path: '/p/:projectId/tickets/new',
      name: 'ticket-new',
      component: () => import('./views/TicketNewView.vue'),
      props: (route) => ({
        projectId: String(route.params.projectId),
        status: typeof route.query.status === 'string' ? route.query.status : undefined,
      }),
    },
    // The chat page was a project's: it opens on that project's conversation now.
    {
      path: '/p/:projectId/chat',
      redirect: (to) => ({ name: 'chat', query: { ...to.query, project: to.params.projectId } }),
    },
    {
      path: '/p/:projectId/tickets/:ticketId',
      name: 'ticket',
      component: () => import('./views/TicketView.vue'),
      props: (route) => ({
        projectId: String(route.params.projectId),
        ticketId: Number(route.params.ticketId),
      }),
    },
    {
      path: '/p/:projectId/tickets/:ticketId/preview',
      name: 'ticket-preview',
      component: () => import('./views/PreviewView.vue'),
      props: (route) => ({
        projectId: String(route.params.projectId),
        ticketId: Number(route.params.ticketId),
      }),
      meta: { bare: true },
    },
    {
      path: '/chat',
      name: 'chat',
      component: () => import('./views/ChatView.vue'),
      props: (route) => ({
        project: typeof route.query.project === 'string' ? route.query.project : undefined,
        conversation:
          typeof route.query.conversation === 'string' ? route.query.conversation : undefined,
      }),
    },
    {
      path: '/automations',
      name: 'automations-overview',
      component: () => import('./views/AutomationsOverviewView.vue'),
    },
    { path: '/runs', name: 'runs', component: () => import('./views/RunsView.vue') },
    { path: '/usage', name: 'usage', component: () => import('./views/UsageView.vue') },
    { path: '/system', name: 'system', component: () => import('./views/SystemView.vue') },
    { path: '/users', name: 'users', component: () => import('./views/UsersView.vue') },
    {
      path: '/runs/:runId',
      name: 'run',
      component: () => import('./views/RunView.vue'),
      props: true,
    },
    { path: '/questions', name: 'questions', component: () => import('./views/QuestionsView.vue') },
    {
      path: '/projects',
      name: 'projects',
      // Old edit link (?project=<id>): the project's settings page.
      beforeEnter: (to) =>
        typeof to.query.project === 'string'
          ? { name: 'project-settings', params: { projectId: to.query.project } }
          : undefined,
      component: () => import('./views/ProjectsView.vue'),
    },
    {
      path: '/projects/new',
      name: 'project-new',
      component: () => import('./views/ProjectNewView.vue'),
    },
    { path: '/settings', name: 'settings', component: () => import('./views/SettingsView.vue') },
    {
      path: '/onboarding',
      name: 'onboarding',
      component: () => import('./views/OnboardingView.vue'),
      meta: { bare: true },
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior: (to) => (to.hash ? { el: to.hash } : undefined),
})

// The system and users pages, and the onboarding (it installs a first harness), are the
// administrators' (the API refuses them to the others).
router.beforeEach((to) => {
  const adminOnly = ['system', 'users', 'onboarding'].includes(String(to.name))
  if (adminOnly && !useAuthStore().isAdmin) return { name: 'home' }
})

// As long as no harness is installed, the agents cannot do anything: onboarding, for the
// administrators who install them.
router.beforeEach(async (to) => {
  if (to.name === 'onboarding' || to.name === 'settings' || !useAuthStore().isAdmin) return
  const harnesses = useHarnessesStore()
  try {
    await harnesses.ensure()
  } catch {
    return
  }
  if (!harnesses.ready.length && !harnesses.list.some((h) => h.status === 'installing')) {
    return { name: 'onboarding' }
  }
})
