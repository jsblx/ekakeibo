/**
 * Registers the service worker and calls onUpdate when a new version is installed and waiting.
 * The function given to onUpdate activates that version and reloads the page.
 * Returns a function that stops watching.
 */
export function watchForUpdate(onUpdate: (apply: () => void) => void): () => void {
  if (!('serviceWorker' in navigator)) return () => undefined
  const serviceWorker = navigator.serviceWorker
  const stop = new AbortController()
  const { signal } = stop
  let registration: ServiceWorkerRegistration | undefined
  let accepted = false

  const offer = (worker: ServiceWorker) => {
    // Without a controller this is the first install, not an update.
    if (signal.aborted || !serviceWorker.controller) return
    onUpdate(() => {
      accepted = true
      // Another tab may have activated it already; then only the reload is left to do.
      if (worker.state === 'activated') window.location.reload()
      else worker.postMessage('activate-update')
    })
  }

  // The first install also changes the controller, so reload only after the person agreed.
  serviceWorker.addEventListener('controllerchange', () => accepted && window.location.reload(), { signal })

  // An installed app can stay open for days, so look for a new version whenever it comes back.
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.visibilityState === 'visible') registration?.update().catch(() => undefined)
    },
    { signal },
  )

  serviceWorker
    .register('/sw.js')
    .then((registered) => {
      registration = registered
      const watch = (worker: ServiceWorker) =>
        worker.addEventListener('statechange', () => worker.state === 'installed' && offer(worker), { signal })
      if (registered.waiting) offer(registered.waiting)
      if (registered.installing) watch(registered.installing)
      registered.addEventListener('updatefound', () => registered.installing && watch(registered.installing), {
        signal,
      })
    })
    .catch((error: unknown) => console.error('The service worker could not be registered:', error))

  return () => stop.abort()
}
