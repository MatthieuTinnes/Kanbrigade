import { onScopeDispose, ref } from 'vue'

const now = ref(Date.now())
let subscribers = 0
let timer: ReturnType<typeof setInterval> | undefined

/** Shared clock, refreshed every 30 s, for durations and "ago" times. */
export function useNow() {
  if (subscribers++ === 0) timer = setInterval(() => (now.value = Date.now()), 30_000)
  onScopeDispose(() => {
    if (--subscribers === 0) clearInterval(timer)
  })
  return now
}
