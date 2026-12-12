const CACHE_NAME = 'granthalay-v2.1.0';
const ASSETS = [
  './',
  './index.html',
  './style.css',
  './storage.js',
  './zip_epub.js',
  './translator.js',
  './tts_engine.js',
  './page_curl.js',
  './reading_tools.js',
  './reader.js',
  './app.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon.svg'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = e.request.url || '';
  if (url.includes('translate.googleapis.com') || url.includes('mymemory.translated.net') || url.includes('generativelanguage.googleapis.com')) {
    return;
  }
  e.respondWith(
    caches.match(e.request).then((cached) => cached || fetch(e.request).catch(() => caches.match('./index.html')))
  );
});
