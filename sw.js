// Keeps the app itself and the map pictures you have viewed. Raise VERSION whenever any app file changes.
const VERSION = 'loo-v3', TILES = 'loo-tiles', MAX_TILES = 1500;
const SHELL = ['./', 'style.css', 'config.js', 'logic.js', 'app.js', 'vendor/leaflet.js', 'vendor/leaflet.css', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];
importScripts('config.js');
const TILE_HOST = new URL(self.LOO_CONFIG.tiles.replace(/[{}]/g, '')).origin;

self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('loo-') && k !== VERSION && k !== TILES).map(k => caches.delete(k)))).then(() => self.clients.claim())));

let added = 0;
async function tile(req, e) {
  const cache = await caches.open(TILES), hit = await cache.match(req);
  const fresh = fetch(req).then(async r => {
    if (r.ok) {
      await cache.put(req, r.clone());
      if (++added % 50 === 0) { const ks = await cache.keys(); await Promise.all(ks.slice(0, Math.max(0, ks.length - MAX_TILES)).map(k => cache.delete(k))); }
    }
    return r;
  });
  if (hit) { e.waitUntil(fresh.catch(() => {})); return hit; }
  return fresh.catch(() => Response.error());
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.origin === TILE_HOST) return e.respondWith(tile(e.request, e));
  if (u.origin !== location.origin) return;
  if (e.request.mode === 'navigate') return e.respondWith(caches.open(VERSION).then(c => c.match('./')).then(r => r || fetch(e.request)));
  e.respondWith(caches.open(VERSION).then(c => c.match(e.request)).then(r => r || fetch(e.request)));
});
