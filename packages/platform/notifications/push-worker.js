// Shows on this device what happens in the app, also while it is closed. An app serves this file as `/push-worker.js`.
// It keeps no pages and no files, so the app itself always comes from its server.

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('push', (event) => {
  const entry = read(event.data);
  if (!entry?.text) return;
  event.waitUntil(
    self.registration.showNotification(entry.text, {
      body: entry.detail,
      tag: entry.id,
      icon: '/apple-touch-icon.png',
      data: { url: inApp(entry.url) },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(open(inApp(event.notification.data?.url)));
});

/** What the app sent. Nothing for a message without content or with another one, such as a test of the browser's tools. */
function read(data) {
  try {
    return data.json();
  } catch {
    return undefined;
  }
}

/** A page of the app itself, as its router takes it: without the origin. For any other address, the page with all notifications. */
function inApp(url) {
  const { origin } = self.location;
  if (typeof url === 'string' && URL.canParse(url, origin)) {
    const { href } = new URL(url, origin);
    // Two slashes at the start would name another site.
    if (href.startsWith(origin + '/')) return href.slice(origin.length).replace(/^\/+/, '/');
  }
  return '/notifications';
}

/** In the app where it is open, without loading it again. Otherwise in a new window. */
async function open(url) {
  for (const page of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
    if (await shows(page, url)) return page.focus();
  }
  return self.clients.openWindow(url);
}

/** Only the app answers. Its other pages, such as an article for visitors, don't. */
function shows(page, url) {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => resolve(true);
    setTimeout(() => resolve(false), 500);
    page.postMessage({ open: url }, [port2]);
  });
}
