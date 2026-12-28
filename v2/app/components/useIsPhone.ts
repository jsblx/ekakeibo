import { useSyncExternalStore } from 'react'

/** The same width below which the style sheets take the screen for a phone. */
const PHONE = '(max-width: 768px)'

function subscribe(onChange: () => void) {
  const query = window.matchMedia?.(PHONE)
  query?.addEventListener('change', onChange)
  return () => query?.removeEventListener('change', onChange)
}

/**
 * Whether this is a phone's screen, for what is only offered on a bigger one. A narrow list on a wide
 * screen is not a phone: DataList decides about its rows by itself.
 */
export function useIsPhone() {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia?.(PHONE).matches ?? false,
    () => false,
  )
}
