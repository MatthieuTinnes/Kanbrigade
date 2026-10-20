import { createRouter, createWebHistory } from 'vue-router'
import { useProjectsStore } from './stores/projects'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'home',
      // Le tableau du dernier projet ouvert, ou la liste des projets.
      beforeEnter: async () => {
        const projects = useProjectsStore()
        if (!projects.loaded) await projects.fetchAll().catch(() => undefined)
        const id = projects.defaultProjectId
        return id ? { name: 'board', params: { projectId: id } } : { name: 'projects' }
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
      path: '/p/:projectId/tickets/:ticketId',
      name: 'ticket',
      component: () => import('./views/TicketView.vue'),
      props: (route) => ({
        projectId: String(route.params.projectId),
        ticketId: Number(route.params.ticketId),
      }),
    },
    { path: '/runs', name: 'runs', component: () => import('./views/RunsView.vue') },
    {
      path: '/runs/:runId',
      name: 'run',
      component: () => import('./views/RunView.vue'),
      props: true,
    },
    { path: '/questions', name: 'questions', component: () => import('./views/QuestionsView.vue') },
    { path: '/projects', name: 'projects', component: () => import('./views/ProjectsView.vue') },
    { path: '/settings', name: 'settings', component: () => import('./views/SettingsView.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
