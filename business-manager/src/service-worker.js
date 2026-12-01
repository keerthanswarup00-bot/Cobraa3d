const quickCache = 'cobraa-quick-__COBRAA_BUILD__'
const quickAssets = [] /*__QUICK_ASSETS__*/
const quickPaths = new Set(quickAssets)
self.addEventListener('install', event => {
  if (!quickAssets.length) return
  event.waitUntil((async () => {
    const cache = await caches.open(quickCache)
    await Promise.all(quickAssets.map(async path => {
      try {
        const response = await fetch(path, {cache:'no-store',redirect:'error'})
        if (response.ok) await cache.put(path,response)
      } catch {
        // Offline availability is best effort. Installation and online access still work.
      }
    }))
  })())
})
self.addEventListener('message', event => {
  if (event.data === 'ACTIVATE_UPDATE') event.waitUntil(self.skipWaiting())
})
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter(key=>key.startsWith('cobraa-quick-')&&key!==quickCache).map(key=>caches.delete(key)))
    await self.clients.claim()
  })())
})
self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || request.method && request.method !== 'GET') return
  const isQuick = url.pathname === '/quick' || url.pathname === '/quick/'
  const navigate = request.mode === 'navigate'
  if (!navigate && (!quickPaths.has(url.pathname) || isQuick)) return
  event.respondWith(fetch(request, {cache:'no-store'}).catch(async () => {
    if (navigate ? isQuick : quickPaths.has(url.pathname)) {
      const cached = await caches.match(navigate?'/quick':url.pathname,{cacheName:quickCache}).catch(()=>undefined)
      if (cached) return cached
    }
    return new Response(
      '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cobraa3D is offline</title><main><h1>Connection unavailable</h1><p>Reconnect and reload to open Cobraa3D Business Manager.</p></main></html>',
      {status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}}
    )
  }))
})
