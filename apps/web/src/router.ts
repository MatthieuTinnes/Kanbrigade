import { createRouter, createWebHistory } from 'vue-router'
import BoardView from './views/BoardView.vue'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'board', component: BoardView },
    {
      path: '/tickets/:id',
      name: 'ticket',
      component: () => import('./views/TicketView.vue'),
      props: (route) => ({ id: Number(route.params.id) }),
    },
  ],
})
