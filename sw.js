'use strict';

const VERSION = '0.1';
const BUILD = 'experimental-reader-20261213-fcf7a4a4';
const scopeURL = new URL(self.registration.scope);
const shellURL = new URL('index.html', scopeURL).href;
const cachePrefix = 'wasteland-ventures-experimental:' + encodeURIComponent(scopeURL.href) + ':';
const cacheName = cachePrefix + BUILD;
const manifestPaths = new Set(
  ['manifest.webmanifest', 'manifest-dark.webmanifest', 'manifest-fallout.webmanifest']
    .map(name => new URL(name, scopeURL).pathname)
);

// The primary reader is self-contained. Cache the legacy translation only if requested.
// Ports, sibling Pages projects and unrelated files never share these cache keys.
function cacheKey(request) {
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== scopeURL.origin) return null;
  if (request.mode === 'navigate' &&
      (url.pathname === scopeURL.pathname || url.pathname === new URL(shellURL).pathname)) {
    return shellURL;
  }
  if (url.pathname === new URL('assets/legacy-en.gz',scopeURL).pathname) return url.origin + url.pathname;
  return manifestPaths.has(url.pathname) ? url.origin + url.pathname : null;
}

function canStore(response, key) {
  if (response.status !== 200) return false;
  const finalURL = new URL(response.url);
  if (finalURL.origin !== scopeURL.origin || !finalURL.pathname.startsWith(scopeURL.pathname)) return false;
  if (key.endsWith('/assets/legacy-en.gz')) return !/text\/html/i.test(response.headers.get('Content-Type') || '');
  const contentType = response.headers.get('Content-Type') || '';
  return key === shellURL ? /text\/html/i.test(contentType) : /json/i.test(contentType);
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const response = await fetch(shellURL, { cache: 'reload', credentials: 'same-origin' });
    if (!canStore(response, shellURL)) throw new Error('Experimental reader could not be cached.');
    const cache = await caches.open(cacheName);
    await cache.put(shellURL, response);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(cachePrefix) && name !== cacheName)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function cached(key) {
  try {
    return await caches.match(key, { cacheName });
  } catch {
    return undefined;
  }
}

self.addEventListener('fetch', event => {
  const key = cacheKey(event.request);
  if (!key) return;
  event.respondWith((async () => {
    let fresh;
    try {
      fresh = await fetch(event.request);
    } catch {
      return (await cached(key)) || Response.error();
    }
    if (fresh.status >= 500) return (await cached(key)) || fresh;
    if (canStore(fresh, key)) {
      // A quota or storage failure must not turn a successful online visit into an error.
      const copy = fresh.clone();
      event.waitUntil(caches.open(cacheName).then(cache => cache.put(key, copy)).catch(() => {}));
    }
    return fresh;
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type !== 'RULEBOOK_OFFLINE_STATUS' || !event.ports[0]) return;
  event.waitUntil((async () => {
    event.ports[0].postMessage({
      type: 'RULEBOOK_OFFLINE_STATUS', ready: Boolean(await cached(shellURL)),
      version: VERSION, build: BUILD
    });
  })());
});
