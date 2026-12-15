// Runbook is online-only in v1 (spec 1). This worker only makes the app installable;
// it never serves stale data.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) =>
  event.waitUntil(self.clients.claim()),
)
self.addEventListener('fetch', () => {})
