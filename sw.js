
/* أبو حمزة - Service Worker */

const CACHE = 'abu-hamza-v10';

const ASSETS = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png'
];

/* تثبيت النسخة الجديدة */
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

/* تفعيل النسخة الجديدة وحذف النسخ القديمة الخاصة بالتطبيق */
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys =>
        Promise.all(
          keys
            .filter(key =>
              key.startsWith('abu-hamza-') && key !== CACHE
            )
            .map(key => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

/* إدارة طلبات الملفات */
self.addEventListener('fetch', event => {

  const request = event.request;

  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  /* لا نتدخل في طلبات المواقع الخارجية */
  if (url.origin !== self.location.origin) return;

  /* صفحات التطبيق: الشبكة أولاً ثم النسخة المحفوظة */
  if (request.mode === 'navigate') {

    event.respondWith(
      fetch(request)
        .then(response => {
          if (response.ok) {
            const copy = response.clone();

            caches.open(CACHE)
              .then(cache => cache.put('./index.html', copy));
          }

          return response;
        })
        .catch(() =>
          caches.match('./index.html')
            .then(cached => cached || Response.error())
        )
    );

    return;
  }

  /* الملفات الأساسية: النسخة المحفوظة أولاً */
  event.respondWith(
    caches.match(request)
      .then(cached => {
        if (cached) return cached;

        return fetch(request)
          .then(response => {

            if (response.ok && response.type === 'basic') {
              const copy = response.clone();

              caches.open(CACHE)
                .then(cache => cache.put(request, copy));
            }

            return response;
          });
      })
  );

});
