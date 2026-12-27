import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock, test } from 'node:test';

const script = new Function(
  'self',
  readFileSync(
    new URL('../packages/platform/notifications/push-worker.js', import.meta.url),
    'utf8'
  )
);

/** Runs the script as a browser does, with these pages of the site open. */
function worker(pages = []) {
  const listeners = {};
  const self = {
    location: { origin: 'https://app.example' },
    addEventListener: (type, listener) => (listeners[type] = listener),
    registration: { showNotification: mock.fn() },
    clients: { matchAll: async () => pages, openWindow: mock.fn() },
  };
  script(self);
  const send = async (type, event) => {
    let work;
    listeners[type]({ ...event, waitUntil: (promise) => (work = promise) });
    await work;
  };
  const press = (url) =>
    send('notificationclick', { notification: { close: mock.fn(), data: { url } } });
  return { self, send, press };
}

test('an entry that comes twice is shown once', async () => {
  const { self, send } = worker();
  const entry = { id: 'n1', text: 'Bob mentioned you.', detail: 'Hi', url: '/posts/1' };
  await send('push', { data: { json: () => entry } });
  const [text, options] = self.registration.showNotification.mock.calls[0].arguments;
  assert.equal(text, 'Bob mentioned you.');
  assert.deepEqual([options.body, options.tag, options.data], ['Hi', 'n1', { url: '/posts/1' }]);
});

test('an entry leads only into the app', async () => {
  for (const [url, opens] of [
    ['https://app.example/posts/1?new=1#c2', '/posts/1?new=1#c2'],
    ['/posts/1', '/posts/1'],
    ['https://app.example//other.example', '/other.example'],
    [undefined, '/notifications'],
    [{ href: '/posts/1' }, '/notifications'],
    ['https://other.example/', '/notifications'],
    ['//other.example', '/notifications'],
    ['/\\other.example', '/notifications'],
    ['javascript:alert(1)', '/notifications'],
    ['blob:https://app.example/0b1c', '/notifications'],
    ['https://', '/notifications'],
  ]) {
    const { self, send } = worker();
    await send('push', { data: { json: () => ({ id: 'n1', text: 'Hi', url }) } });
    assert.equal(self.registration.showNotification.mock.calls[0].arguments[1].data.url, opens);
  }
});

test('a message without an entry shows nothing', async () => {
  const { self, send } = worker();
  await send('push', { data: null });
  await send('push', { data: { json: () => JSON.parse('Test') } });
  await send('push', { data: { json: () => null } });
  assert.equal(self.registration.showNotification.mock.callCount(), 0);
});

test('an entry opens in the app where it is open', async () => {
  const app = {
    focus: mock.fn(),
    postMessage: mock.fn((_, [port]) => {
      port.postMessage(true);
      port.close();
    }),
  };
  const { self, press } = worker([app]);
  await press('/posts/1');
  assert.deepEqual(app.postMessage.mock.calls[0].arguments[0], { open: '/posts/1' });
  assert.equal(app.focus.mock.callCount(), 1);
  assert.equal(self.clients.openWindow.mock.callCount(), 0);
});

test('an entry opens in a new window when only other pages of the site are open', async () => {
  const { self, press } = worker([{ postMessage: (_, [port]) => port.close() }]);
  await press('/posts/1');
  assert.deepEqual(self.clients.openWindow.mock.calls[0].arguments, ['/posts/1']);
  await press('https://other.example/');
  assert.deepEqual(self.clients.openWindow.mock.calls[1].arguments, ['/notifications']);
});
