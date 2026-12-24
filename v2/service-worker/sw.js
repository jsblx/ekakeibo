// Keeps the app's own files so that it opens offline. It must never store an API answer:
// the only write to the cache is the fixed list of build files below.
// scripts/build-service-worker.ts fills in the two placeholders.
const VERSION = '__VERSION__'
const FILES = ['__FILES__']
const CACHE = `app-files-${VERSION}`

self.addEventListener('install', (event) => {
  // No skipWaiting here: the new version waits until the person accepts the update.
  // 'reload' goes past the browser's HTTP cache, which may still hold older files.
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: 'reload' })))),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('message', (event) => {
  if (event.data === 'activate-update') void self.skipWaiting()
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return

  const file = request.mode === 'navigate' ? '/index.html' : url.pathname
  if (!FILES.includes(file)) return
  event.respondWith(
    caches
      .open(CACHE)
      .then((cache) => cache.match(file))
      .then((cached) => cached ?? fetch(request)),
  )
})
