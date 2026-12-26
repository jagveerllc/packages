/** `BugReport.MaxLog` of Jagveer.Platform.Contracts. */
const MAX_LOG = 42_000;
const MAX_ENTRY = 2_000;
const MAX_ENTRIES = 200;

interface Entry {
  time: number;
  kind: string;
  text: string;
}

/** Apart, so that a page which asks its server every second doesn't push the errors out. */
const messages: Entry[] = [];
const requests: Entry[] = [];
let recording = false;

/**
 * Keeps what the console says, the errors that nothing caught and the requests of this page, for a bug report. It stays in
 * memory, and leaves the browser only when the person sends it. `startApp()` calls this first.
 */
export function recordBrowserLog(window: Window & typeof globalThis): void {
  if (recording) return;
  recording = true;
  const { console } = window;
  for (const kind of ['debug', 'log', 'info', 'warn', 'error'] as const) {
    const write = console[kind];
    console[kind] = (...values: unknown[]) => {
      write.apply(console, values);
      keep(messages, kind, values.map(words).join(' '));
    };
  }
  window.addEventListener(
    'error',
    (event) => {
      const file = event.target;
      if (file instanceof window.Element) {
        // The event has no message for a picture or a script.
        const { localName, src, href } = file as HTMLElement & { src?: string; href?: string };
        keep(messages, 'error', `<${localName}> didn't load: ${src ?? href ?? ''}`);
      } else {
        unlessLogged(event, () => words(event.error ?? event.message));
      }
    },
    true
  );
  window.addEventListener('unhandledrejection', (event) =>
    unlessLogged(event, () => `Unhandled rejection: ${words(event.reason)}`)
  );
  if (!window.PerformanceObserver) return;
  new window.PerformanceObserver((list) => {
    for (const request of list.getEntries() as PerformanceResourceTiming[]) {
      if (!['fetch', 'xmlhttprequest'].includes(request.initiatorType)) continue;
      const url = request.name.replace(`${window.location.origin}/`, '/');
      const status = request.responseStatus || 'without a status';
      const time = window.performance.timeOrigin + request.startTime;
      keep(requests, 'request', `${url} ${status}, ${Math.round(request.duration)} ms`, time);
    }
  }).observe({ type: 'resource', buffered: true });
}

/** One entry a line, the oldest first. The newest ones, when there are too many. */
export function browserLog(): string {
  const entries = [...messages, ...requests].sort((a, b) => a.time - b.time);
  const lines: string[] = [];
  let length = 0;
  for (const { time, kind, text } of entries.reverse()) {
    const line = `${new Date(time).toISOString()} ${kind.padEnd(7)} ${text}`;
    length += line.length + 1;
    if (length > MAX_LOG) break;
    lines.unshift(line);
  }
  return lines.join('\n');
}

/** Angular takes an error over once the app runs, and writes it to the console. */
function unlessLogged(event: Event, text: () => string): void {
  setTimeout(() => {
    if (!event.defaultPrevented) keep(messages, 'error', text());
  });
}

function keep(entries: Entry[], kind: string, text: string, time = Date.now()): void {
  entries.push({
    time,
    kind,
    text: withoutSecrets(text.slice(0, 2 * MAX_ENTRY)).slice(0, MAX_ENTRY),
  });
  if (entries.length > MAX_ENTRIES) entries.shift();
}

// These routes carry a credential even when they have no query. Omit the whole tail, including any nested resources.
const PRIVATE_PATH =
  /(\/(?:join|invitations\/accept|p|l|api\/(?:public|links|hooks\/s|feeds|unsubscribe|delivery\/media|calendar))\/).*/i;
const KEY = /[\w+/=-]{24,}/;

/** The page is a path on this site. Avoid including encoded variants of a private link. */
export function reportPath(path: string): string {
  if (
    !path.startsWith('/') ||
    path.startsWith('//') ||
    /[\\%\s?#]/.test(path) ||
    path.length > 1000
  )
    return '/…';
  return path
    .replace(PRIVATE_PATH, '$1…')
    .replace(/[^/]+/g, (part) => (KEY.test(part) ? '…' : part));
}

/** Scan each word once, even for a long address with many slashes. Don't serialize request or response objects. */
function withoutSecrets(text: string): string {
  return (
    text
      // A credential can contain spaces, escaped quotes or multiple cookies. Drop the rest of this entry.
      .replace(
        /\b((?:(?:access|refresh|id|session|auth|csrf|xsrf)[_-]?)?token|api[_-]?key|password|(?:client[_-]?)?secret|cookie|authorization)\\?["']?\s*[:=][\s\S]*/i,
        '$1=…'
      )
      .replace(/\b(Bearer|Basic)\s+\S+/gi, '$1 …')
      .replace(/[^\s"'<>()]+/g, (word) => {
        const value = word.split(/[?#]/, 1)[0].replace(PRIVATE_PATH, '$1…');
        return KEY.test(value) || value.includes('%') || /:\/\/[^/]*@/.test(value) ? '…' : value;
      })
  );
}

function words(value: unknown): string {
  try {
    if (value === null || typeof value !== 'object') return String(value);
    const { name, message, stack } = value as Partial<Error>;
    if (typeof message === 'string' && (value instanceof Error || name === 'HttpErrorResponse')) {
      const said = (name ?? 'Error') + ': ' + message;
      return !stack ? said : stack.startsWith(said) ? stack : said + '\n' + stack;
    }
  } catch {
    // An object may have getters that throw.
  }
  return '…';
}
