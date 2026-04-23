/* eslint-disable no-restricted-globals */
/**
 * SplitDash Service Worker – cache-first for the app shell, network-first
 * for anything else. This is a deliberately small SW: it ships the shell,
 * falls back to the cached index.html on navigation, and does nothing
 * remote (SplitDash has no backend).
 *
 * Android-focused additions (v2):
 *   - Navigation preload for faster first paint on Android Chrome.
 *   - Cache version bumped so stale v1 shells are evicted cleanly after install.
 *   - Ignores non-GET and cross-origin explicitly (fonts, etc. pass through).
 */

const VERSION = 'splitdash-v2'
const SHELL = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.svg',
  '/icon-192.png',
  '/icon-512.png'
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(SHELL).catch(() => null))
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Enable navigation preload where available – big first-load win on Android Chrome.
      if (self.registration.navigationPreload) {
        try { await self.registration.navigationPreload.enable() } catch {}
      }
      const keys = await caches.keys()
      await Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))
      await self.clients.claim()
    })()
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return

  const url = new URL(req.url)
  // Don't touch cross-origin requests (fonts, etc) – let the browser handle them.
  if (url.origin !== self.location.origin) return

  // Navigation requests → network first (with preload) and offline fallback to cached index.
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const preload = event.preloadResponse ? await event.preloadResponse : null
          const res = preload || (await fetch(req))
          const copy = res.clone()
          caches.open(VERSION).then((c) => c.put('/index.html', copy)).catch(() => {})
          return res
        } catch {
          const cached = await caches.match('/index.html')
          return cached || Response.error()
        }
      })()
    )
    return
  }

  // Static assets → cache first, network fallback, cache on the way back.
  event.respondWith(
    caches.match(req).then(
      (cached) =>
        cached ||
        fetch(req)
          .then((res) => {
            // Only cache successful same-origin responses.
            if (res.ok && res.type === 'basic') {
              const copy = res.clone()
              caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {})
            }
            return res
          })
          .catch(() => cached)
    )
  )
})

// Allow the page to trigger an immediate SW update (e.g., after a new deploy).
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting()
})
