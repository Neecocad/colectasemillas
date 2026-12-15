// Service Worker — guarda una copia de la app en el celular para que funcione sin señal.
// Al cambiar cualquier archivo de la lista, subir CACHE (y VERSION en js/app.js).
const CACHE = 'colecta-semillas-v13';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/styles.css',
  './js/app.js',
  './js/catalog.js',
  './js/catalogos-datos.js',
  './js/combobox.js',
  './js/cuencas.js',
  './js/cuencas-poligonos.json',
  './js/db.js',
  './js/recolectores-datos.js',
  './js/sync.js',
  './js/export.js',
  './js/utm.js',
  './js/xlsx-mini.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/logo-guayacanes.jpg',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Red primero: con internet baja la última versión y refresca la copia guardada;
// sin señal (terreno) usa lo último guardado.
// `cache: 'no-cache'` obliga a preguntarle al servidor si el archivo cambió, en
// vez de usar la copia temporal del navegador (GitHub Pages la guarda hasta 10
// minutos). Sin esto, tras una actualización podía mezclarse la pantalla nueva
// con el código anterior y quedar listas sin llenar (pasó con la v12).
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (!e.request.url.startsWith(self.location.origin)) return;

  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then((resp) => {
        if (resp && resp.ok) {
          const copy = resp.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return resp;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((cached) => cached || caches.match('./index.html')))
  );
});
