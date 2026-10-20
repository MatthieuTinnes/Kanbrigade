import { onScopeDispose, ref } from 'vue'

export const MOBILE_QUERY = '(max-width: 720px)'

/** Vrai sous 720 px de large : navigation du bas et vues mobiles. */
export function useIsMobile() {
  const query = window.matchMedia(MOBILE_QUERY)
  const isMobile = ref(query.matches)
  const update = (event: MediaQueryListEvent) => (isMobile.value = event.matches)
  query.addEventListener('change', update)
  onScopeDispose(() => query.removeEventListener('change', update))
  return isMobile
}
