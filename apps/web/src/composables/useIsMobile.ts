import { onScopeDispose, ref } from 'vue'

const MOBILE_QUERY = '(max-width: 720px)'

/** True under 720 px wide: bottom navigation and mobile views. */
export function useIsMobile() {
  const query = window.matchMedia(MOBILE_QUERY)
  const isMobile = ref(query.matches)
  const update = (event: MediaQueryListEvent) => (isMobile.value = event.matches)
  query.addEventListener('change', update)
  onScopeDispose(() => query.removeEventListener('change', update))
  return isMobile
}
