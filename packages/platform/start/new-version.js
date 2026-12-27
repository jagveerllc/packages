// Loads the page again when one of the app's own files is gone, because a new version has replaced it. While an update
// runs, the page can come from the new version and its files from the old one. An app serves this file as
// `/new-version.js`, and `index.html` loads it before everything else.

(() => {
  /** Seconds before each try. The two versions are there together for about half a minute. */
  const WAITS = [0.1, 5, 10, 10, 20];
  /** Milliseconds until the tries count anew. They end long before, so a page can never go on loading itself. */
  const FORGET = 10 * 60_000;
  const KEY = 'new-version';
  const WORDS = {
    en: [
      'A new version is on its way. This page loads again by itself.',
      "The page couldn't be loaded.",
      'Try again',
    ],
    de: [
      'Eine neue Version kommt. Diese Seite lädt sich von selbst neu.',
      'Die Seite konnte nicht geladen werden.',
      'Erneut versuchen',
    ],
    es: [
      'Llega una nueva versión. Esta página se vuelve a cargar sola.',
      'No se pudo cargar la página.',
      'Reintentar',
    ],
    fr: [
      'Une nouvelle version arrive. Cette page se recharge toute seule.',
      'La page n’a pas pu être chargée.',
      'Réessayer',
    ],
  };
  const [COMING, FAILED, AGAIN] =
    WORDS[
      navigator.languages.map((code) => code.slice(0, 2)).find((code) => code in WORDS) ?? 'en'
    ];
  let waiting = false;

  /** Counts a try and says how long to wait for it. Undefined after the last one, or when nothing can count them. */
  function nextWait() {
    try {
      let { since, tries } = JSON.parse(sessionStorage.getItem(KEY)) ?? {};
      if (!(Date.now() - since < FORGET)) [since, tries] = [Date.now(), 0];
      sessionStorage.setItem(KEY, JSON.stringify({ since, tries: tries + 1 }));
      return WAITS[tries];
    } catch {
      return undefined;
    }
  }

  /** Opens the address, or loads the page again. False when that was tried often enough. */
  function load(url = location.href) {
    if (waiting) return true;
    const wait = nextWait();
    if (wait === undefined) {
      say(FAILED, AGAIN);
      return false;
    }
    waiting = true;
    if (wait > 1) say(COMING);
    setTimeout(() => {
      waiting = false;
      if (url === location.href) location.reload();
      else location.assign(url);
    }, wait * 1000);
    return true;
  }

  /** Only where there is nothing else to see. */
  function say(text, button) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => say(text, button), { once: true });
      return;
    }
    const root = document.querySelector('app-root');
    if (!root || root.textContent.trim()) return;
    const card = document.createElement('div');
    card.className = 'startup-error__card';
    const message = document.createElement('p');
    message.className = 'startup-error__message';
    message.textContent = text;
    card.append(message);
    if (button) {
      const again = document.createElement('button');
      again.type = 'button';
      again.className = 'startup-error__retry';
      again.textContent = button;
      again.addEventListener('click', () => {
        try {
          sessionStorage.removeItem(KEY);
        } finally {
          location.reload();
        }
      });
      card.append(again);
    }
    const main = document.createElement('main');
    main.className = 'startup-error';
    main.setAttribute('role', button ? 'alert' : 'status');
    // The style sheet may be what is missing.
    main.style.cssText = 'font-family: system-ui; text-align: center; padding: 3rem';
    document.documentElement.style.colorScheme = 'light dark';
    main.append(card);
    root.replaceChildren(main);
  }

  // What `index.html` itself loads. These events don't bubble, so they are caught on their way down.
  addEventListener(
    'error',
    ({ target }) => {
      if (!target.matches?.('script[src], link[rel="stylesheet"]')) return;
      if ((target.src ?? target.href).startsWith(location.origin + '/')) load();
    },
    true
  );
  // What the app loads later: `startApp` says so, with the address to open. Without one, this page loads again.
  addEventListener('app-file-missing', (event) => {
    const address = event.detail ?? location.href;
    if (!URL.canParse(address, location.href)) return;
    const { href } = new URL(address, location.href);
    if (href.startsWith(location.origin + '/') && load(href)) event.preventDefault();
  });
})();
