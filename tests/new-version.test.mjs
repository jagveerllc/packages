import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock, test } from 'node:test';
import { JSDOM } from 'jsdom';

const source = readFileSync(
  new URL('../packages/platform/start/new-version.js', import.meta.url),
  'utf8'
);

/** A page of the app that has just run the script. `storage` is what the tab remembers from page to page. */
async function open(storage = new Map(), { language = 'en-US', html = '', now = 0 } = {}) {
  const { window } = new JSDOM(`<app-root>${html}</app-root>`, {
    url: 'https://app.example/reports?q=1',
  });
  await new Promise((loaded) => window.addEventListener('load', loaded));
  const location = {
    origin: 'https://app.example',
    href: window.location.href,
    reload: mock.fn(),
    assign: mock.fn(),
  };
  const timers = [];
  const sessionStorage = storage && {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  new Function(
    'document',
    'location',
    'navigator',
    'sessionStorage',
    'addEventListener',
    'setTimeout',
    'Date',
    source
  )(
    window.document,
    location,
    { languages: [language] },
    sessionStorage,
    window.addEventListener.bind(window),
    (run, ms) => timers.push({ run, ms }),
    { now: () => now }
  );
  const missing = (tag, attributes) => {
    const element = Object.assign(window.document.createElement(tag), attributes);
    window.document.head.append(element);
    element.dispatchEvent(new window.Event('error'));
  };
  const ask = (url) => {
    const event = new window.CustomEvent('app-file-missing', { detail: url, cancelable: true });
    return !window.dispatchEvent(event);
  };
  return { window, location, timers, missing, ask, text: () => window.document.body.textContent };
}
const main = { src: 'https://app.example/main-ABCD1234.js' };

test('a missing script or style sheet of the app loads the page again, once however many are missing', async () => {
  const page = await open();
  page.missing('script', main);
  page.missing('link', { rel: 'stylesheet', href: 'https://app.example/styles-ABCD1234.css' });
  assert.equal(page.timers.length, 1);
  page.timers[0].run();
  assert.equal(page.location.reload.mock.callCount(), 1);
});

test('nothing else does: a picture, a script from elsewhere, an error in the code', async () => {
  const page = await open();
  page.missing('img', { src: 'https://app.example/logo.svg' });
  page.missing('script', { src: 'https://other.example/widget.js' });
  page.missing('link', { rel: 'icon', href: 'https://app.example/favicon.ico' });
  page.window.dispatchEvent(new page.window.ErrorEvent('error', { message: 'Oops' }));
  assert.equal(page.timers.length, 0);
});

test('it ends after five tries in a tab, also when every page fails, and says so', async () => {
  const tab = new Map();
  const waits = [];
  let page;
  for (let load = 0; load < 20; load++) {
    page = await open(tab, { now: load * 20_000 });
    page.missing('script', main);
    waits.push(...page.timers.map(({ ms }) => ms));
  }
  assert.deepEqual(waits, [100, 5000, 10_000, 10_000, 20_000]);
  assert.match(page.text(), /couldn't be loaded/);

  page.window.document.querySelector('button').click();
  assert.equal(page.location.reload.mock.callCount(), 1);
  assert.equal(tab.size, 0);
});

test('the tries count anew for the next update', async () => {
  const tab = new Map();
  for (let load = 0; load < 6; load++) (await open(tab)).missing('script', main);
  const later = await open(tab, { now: 11 * 60_000 });
  later.missing('script', main);
  assert.equal(later.timers.length, 1);
});

test('a tab that remembers nothing is never loaded again', async () => {
  const page = await open(null);
  page.missing('script', main);
  assert.equal(page.timers.length, 0);
  assert.match(page.text(), /couldn't be loaded/);
});

test('while it waits the page says why, in the language of the browser', async () => {
  const tab = new Map();
  (await open(tab)).missing('script', main);
  const page = await open(tab, { language: 'de-AT' });
  page.missing('script', main);
  assert.match(page.text(), /Eine neue Version/);
  assert.equal(page.window.document.querySelector('[role=status] button'), null);
});

test('the app asks for the address it could not open, and what is on the page stays', async () => {
  const tab = new Map();
  const page = await open(tab, { html: '<main>A draft</main>' });
  assert.equal(page.ask('https://app.example/settings'), true);
  page.timers[0].run();
  assert.deepEqual(page.location.assign.mock.calls[0].arguments, ['https://app.example/settings']);
  for (let load = 0; load < 4; load++) (await open(tab)).ask('https://app.example/settings');
  assert.equal((await open(tab)).ask('https://app.example/settings'), false);
  assert.equal(page.text(), 'A draft');
});

test('without an address it loads this page again', async () => {
  const page = await open();
  assert.equal(page.ask(undefined), true);
  page.timers[0].run();
  assert.equal(page.location.reload.mock.callCount(), 1);
  assert.equal(page.location.assign.mock.callCount(), 0);
});

test('it opens addresses of the app only', async () => {
  const page = await open();
  for (const url of [
    'https://other.example/',
    '//other.example',
    'javascript:alert(1)',
    'blob:https://app.example/0b1c',
    'https://',
  ]) {
    assert.equal(page.ask(url), false);
  }
  assert.equal(page.timers.length, 0);
});
