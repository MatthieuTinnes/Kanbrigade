import { onScopeDispose, watch, type Ref } from 'vue'

/**
 * Closes a popover when the user presses outside `root` (its trigger and its panel). Escape is
 * left to the component, which stops it there so that the chat panel stays open.
 */
export function useDismiss(root: Readonly<Ref<HTMLElement | null>>, open: Ref<boolean>) {
  function onPointerDown(event: PointerEvent) {
    if (root.value && !root.value.contains(event.target as Node)) open.value = false
  }
  watch(open, (value) => {
    if (value) document.addEventListener('pointerdown', onPointerDown, true)
    else document.removeEventListener('pointerdown', onPointerDown, true)
  })
  onScopeDispose(() => document.removeEventListener('pointerdown', onPointerDown, true))
}
