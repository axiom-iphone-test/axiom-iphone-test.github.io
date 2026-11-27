// AXIOM offline shell worker. The build writes this file to dist/sw.js with the constants below filled in.
//
// Install: fetches every precached file, checks its SHA-256 against the build report, and stores it in
// one new cache. If any file is missing or does not match, the install fails and that new cache is
// deleted. The previously active cache is not touched.
// Activate: deletes only caches whose names start with the app prefix and are not the current cache.
// Fetch: serves same-origin GET requests inside this scope from the current cache, and falls back to the
// network only for a file that is not cached. Navigations always get the shell entry (index.html).
// No skipWaiting and no clients.claim: a new version takes over only after every open AXIOM page is closed.
//
// Caches are never shared with other origins, and this worker never writes to IndexedDB.

const CACHE_NAME = "axiom-shell-v1.0.0-c105e8f1f0e144c1";
const SHELL_LABEL = "v1.0.0";
const ASSETS = [{"path":"assets/index-BK4V41QM.css","sha256":"9dfe1d6966033a630b471e8969b305dac78b4734051977d697f68cc06b468a88"},{"path":"assets/index-DNbvfgqT.js","sha256":"65a97512e9d57a1434b3453fad872b2266bbea4baccec504a107c965639ef403"},{"path":"icons/apple-touch-icon.png","sha256":"180d3dbda67fe4ecf2a37d5d4d9eee6d7ee3cb3a16df4c77d3d03f047acfcd6d"},{"path":"icons/icon-192.png","sha256":"fcd10d7a558548e6d92c7cf3e239a3589c9dce671bd1553c594aaf3ba4844d3c"},{"path":"icons/icon-512.png","sha256":"3d635ef67862f7a5de5eacd5474b590713298e774abfc5d02940437bf11a6b77"},{"path":"icons/icon-maskable-512.png","sha256":"3d635ef67862f7a5de5eacd5474b590713298e774abfc5d02940437bf11a6b77"},{"path":"index.html","sha256":"77fe86c51c2711f7316dbeff396855f0a10594412c1953492009a65459e66e29"},{"path":"manifest.webmanifest","sha256":"7b900479a50c0dce77aaaeaad0b31dbf1324e7b36158189055ba94af8fcf59fe"}];
const OWNED_PREFIX = 'axiom-shell-';
const SCOPE_URL = new URL('./', self.location.href);
const ENTRY_PATH = 'index.html';

// Cache ownership is per scope. Several copies of the app can share one origin under different paths,
// so each copy's cache name ends with a token derived from its own scope path. Activation and install
// only ever touch names carrying this token.
let scopeTokenPromise = null;
function scopeToken() {
  if (scopeTokenPromise === null) {
    scopeTokenPromise = sha256Hex(new TextEncoder().encode(SCOPE_URL.pathname)).then((hex) => hex.slice(0, 8));
  }
  return scopeTokenPromise;
}
async function ownedCacheName() {
  return `${CACHE_NAME}-s${await scopeToken()}`;
}

function assetUrl(path) {
  return new URL(path, SCOPE_URL).href;
}

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function installShell() {
  const name = await ownedCacheName();
  // The name is derived from content, so no active cache can share it. Start from a clean slate.
  await caches.delete(name);
  const cache = await caches.open(name);
  try {
    for (const asset of ASSETS) {
      const response = await fetch(assetUrl(asset.path), { cache: 'reload' });
      if (!response.ok) throw new Error(`asset ${asset.path} returned ${response.status}`);
      const body = await response.arrayBuffer();
      const actual = await sha256Hex(body);
      if (actual !== asset.sha256) throw new Error(`asset ${asset.path} does not match the build report`);
      const type = response.headers.get('content-type');
      await cache.put(assetUrl(asset.path), new Response(body, { headers: type ? { 'content-type': type } : {} }));
    }
  } catch (error) {
    await caches.delete(name);
    throw error;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(installShell());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const token = await scopeToken();
      const current = await ownedCacheName();
      for (const name of await caches.keys()) {
        if (name.startsWith(OWNED_PREFIX) && name.endsWith(`-s${token}`) && name !== current) await caches.delete(name);
      }
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(SCOPE_URL.href)) return;
  event.respondWith(
    (async () => {
      const key = request.mode === 'navigate' ? assetUrl(ENTRY_PATH) : request.url;
      const name = await ownedCacheName();
      if (await caches.has(name)) {
        const cache = await caches.open(name);
        const hit = await cache.match(key);
        if (hit) return hit;
      }
      return fetch(request);
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'status' || !event.ports[0]) return;
  event.waitUntil(
    (async () => {
      let present = 0;
      const name = await ownedCacheName();
      if (await caches.has(name)) {
        const cache = await caches.open(name);
        for (const asset of ASSETS) {
          if (await cache.match(assetUrl(asset.path))) present += 1;
        }
      }
      event.ports[0].postMessage({
        label: SHELL_LABEL,
        cacheName: name,
        present,
        total: ASSETS.length,
        complete: present === ASSETS.length,
      });
    })(),
  );
});
