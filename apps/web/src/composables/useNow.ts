import { onScopeDispose, ref } from 'vue'

const now = ref(Date.now())
let subscribers = 0
let timer: ReturnType<typeof setInterval> | undefined

/** Horloge partagée, rafraîchie toutes les 30 s, pour les durées et les « il y a ». */
export function useNow() {
  if (subscribers++ === 0) timer = setInterval(() => (now.value = Date.now()), 30_000)
  onScopeDispose(() => {
    if (--subscribers === 0) clearInterval(timer)
  })
  return now
}
