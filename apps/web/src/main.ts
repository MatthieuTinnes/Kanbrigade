import '@fontsource-variable/inter'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import { createPinia } from 'pinia'
import { createApp } from 'vue'
import { api } from './api/client'
import App from './App.vue'
import { i18n } from './i18n'
import { router } from './router'
import { useAuthStore } from './stores/auth'
import LoginView from './views/LoginView.vue'
import './styles/tokens.css'
import './styles/base.css'
import './styles/markdown.css'

// Fallback language until the settings are loaded.
document.documentElement.lang = i18n.global.locale.value

// Multi-user mode without a session: only the login screen, no store or WebSocket starts.
// Server unreachable: the application starts anyway and shows it is offline.
void api
  .session()
  .catch(() => undefined)
  .then((session) => {
    if (session?.multiUser && !session.user) {
      createApp(LoginView).use(i18n).mount('#app')
      return
    }
    const pinia = createPinia()
    if (session) useAuthStore(pinia).session = session
    createApp(App).use(pinia).use(i18n).use(router).mount('#app')
    // A notification clicked while the app is open: the service worker asks for its page.
    navigator.serviceWorker?.addEventListener('message', (event: MessageEvent) => {
      const { type, url } = (event.data ?? {}) as { type?: string; url?: unknown }
      if (type === 'navigate' && typeof url === 'string' && url.startsWith('/')) {
        void router.push(url)
      }
    })
  })
