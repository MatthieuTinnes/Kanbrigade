import type { AuthSession } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'
import { usePushStore } from '@/stores/push'

/** Who uses the interface: the SSO user in multi-user mode, else the implicit one. */
export const useAuthStore = defineStore('auth', () => {
  const session = ref<AuthSession>({ multiUser: false, user: null })

  const user = computed(() => session.value.user)
  const multiUser = computed(() => session.value.multiUser)
  const isAdmin = computed(() => session.value.user?.role === 'admin')

  /** After a lost connection: if the session is gone, the login screen takes over. */
  async function check() {
    const current = await api.session().catch(() => undefined)
    if (current?.multiUser && !current.user) window.location.reload()
  }

  async function logout() {
    // The next user of this browser must not get this user's notifications.
    await usePushStore()
      .forgetThisDevice()
      .catch(() => undefined)
    const { redirect } = await api.logout()
    window.location.assign(redirect)
  }

  return { session, user, multiUser, isAdmin, check, logout }
})
