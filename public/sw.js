// Friendspace service worker.
// - Push notifications (Phase 5) and opening the right screen when one is tapped.
// - Offline/fast start (Phase 7): the app's own files are kept on the device, so it opens instantly
//   and still shows its screens without internet. Photos, videos and data always come from the
//   internet (they're private and change all the time), so nothing personal is stored here.

const CACHE = 'friendspace-app-v3';
const SHELL = ['/', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/badge-72.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase, Backblaze, Jitsi: straight to the internet

  // Opening a page: try the internet first (to get updates), fall back to the saved copy offline.
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        const copy = fresh.clone();
        caches.open(CACHE).then((c) => c.put('/', copy));
        return fresh;
      } catch {
        return (await caches.match('/')) || Response.error();
      }
    })());
    return;
  }

  // Built app files have a fingerprint in their name (/assets/index-AbC123.js) and never change:
  // serve the saved copy, otherwise download and save it.
  if (url.pathname.startsWith('/assets/') || SHELL.includes(url.pathname) || url.pathname.endsWith('.png')) {
    event.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    })());
  }
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'Friendspace';
  const call = data.call
    ? { // incoming call: long ring-style vibration, stays until answered, Join / Decline buttons
        requireInteraction: true,
        vibrate: [700, 300, 700, 300, 700, 300, 700, 300, 700],
        actions: [{ action: 'join', title: 'Join' }, { action: 'decline', title: 'Decline' }],
      }
    : {};
  event.waitUntil(
    (async () => {
      // If the app is open on screen, it rings by itself (incoming-call screen) — skip the pop-up.
      if (data.call) {
        const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        if (all.some((c) => c.visibilityState === 'visible')) return;
      }
      await self.registration.showNotification(title, {
        body: data.body || '',
        icon: '/icon-192.png',
        badge: '/badge-72.png',
        tag: data.tag,
        renotify: !!data.tag,
        data: { url: data.url || '/' },
        ...call,
      });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const url = new URL(data.url || '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = all.find((c) => c.url.startsWith(self.location.origin));
      if (event.action === 'decline') return undefined;
      if (event.action === 'hangup') {
        // "Hang up" button on the "call still going" notification
        all.forEach((c) => c.postMessage({ type: 'fs-call-hangup' }));
        return undefined;
      }
      if (open) {
        await open.focus();
        // Ask the open app to switch screens itself (no reload, so a running call keeps going)
        open.postMessage({ type: 'fs-navigate', url: new URL(url).pathname + new URL(url).search });
        return undefined;
      }
      return self.clients.openWindow(url);
    })(),
  );
});
