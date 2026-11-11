<script setup lang="ts">
import { AuthError } from '@kanbrigade/shared'
import { computed, onMounted } from 'vue'
import { api } from '@/api/client'

// Mounted on its own, without the router: the address is read from `location`.
const params = new URLSearchParams(window.location.search)
const error = AuthError.safeParse(params.get('authError'))
const loggedOut = params.has('loggedOut')

/** The page to come back to, without the login's own parameters. */
const loginUrl = computed(() => {
  const back = new URLSearchParams(params)
  back.delete('authError')
  back.delete('loggedOut')
  const query = back.toString()
  return api.loginUrl(`${window.location.pathname}${query ? `?${query}` : ''}`)
})

// Straight to the SSO, unless the user just logged out or the login failed.
onMounted(() => {
  if (!error.success && !loggedOut) window.location.replace(loginUrl.value)
})
</script>

<template>
  <main class="login">
    <section class="card panel" aria-labelledby="login-title">
      <span class="logo" aria-hidden="true">K</span>
      <h1 id="login-title">Kanbrigade</h1>
      <p v-if="error.success" class="error-text" role="alert">
        {{ $t(`signIn.errors.${error.data}`) }}
      </p>
      <p v-else-if="loggedOut" class="hint" role="status">{{ $t('signIn.loggedOut') }}</p>
      <p v-else class="hint" role="status">{{ $t('signIn.redirecting') }}</p>
      <a :href="loginUrl" class="btn btn-primary btn-lg">{{ $t('signIn.action') }}</a>
    </section>
  </main>
</template>

<style scoped>
.login {
  display: grid;
  place-items: center;
  min-height: 100dvh;
  padding: 16px;
  background: var(--bg);
}
.panel {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  width: min(100%, 360px);
  padding: 32px 24px;
  text-align: center;
}
h1 {
  margin: 0;
  font-size: 20px;
}
p {
  margin: 0;
}
.hint {
  font-size: 13px;
  color: var(--subtle);
}
.logo {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: var(--radius);
  background: var(--accent);
  color: var(--on-accent);
  font-weight: 700;
  font-size: 18px;
}
.btn {
  width: 100%;
  margin-top: 8px;
}
</style>
