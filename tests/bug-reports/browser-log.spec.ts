import { TestBed } from '@angular/core/testing';
import { BugReports, recordBrowserLog } from '@jagveerllc/platform/bug-reports';
import { provideTestApp } from '@jagveerllc/platform/testing';

const write = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
let seen: (list: { getEntries: () => object[] }) => void;
vi.stubGlobal(
  'PerformanceObserver',
  class {
    constructor(callback: typeof seen) {
      seen = callback;
    }
    observe(): void {}
  }
);
recordBrowserLog(window);
recordBrowserLog(window);

/** What a report made now would have, without the times. */
function log(): string[] {
  TestBed.configureTestingModule({ providers: [provideTestApp()] });
  const reports = TestBed.inject(BugReports);
  reports.start();
  return reports
    .page()!
    .log.split('\n')
    .map((line) => line.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /, ''));
}

describe('recordBrowserLog', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('keeps what the console says once, and still says it', () => {
    console.warn('Three papers', { left: 2 }, null);
    expect(write).toHaveBeenCalledWith('Three papers', { left: 2 }, null);
    expect(log().filter((line) => line === 'warn    Three papers … null')).toHaveLength(1);
  });

  it('has the text of an error, and not what it carries', () => {
    const failure = { name: 'HttpErrorResponse', message: 'Failed: 500', error: 'my diary' };
    console.warn('Loading', new TypeError('No list'), failure);
    const text = log().join('\n');
    expect(text).toMatch(/Loading TypeError: No list\n\s+at /);
    expect(text).toContain('HttpErrorResponse: Failed: 500');
    expect(text).not.toContain('diary');
  });

  it('keeps no queries, tokens or keys', () => {
    console.warn(
      'GET https://app.example.com/w/lab/search?q=flu#part=1 failed, then /api/papers?x=2.'
    );
    console.warn(
      `Bearer eyJhbGciOiJSUzI1NiJ9.${'a1'.repeat(30)}.${'b2'.repeat(30)} and key_${'c3'.repeat(25)}`
    );
    const lines = log();
    expect(lines).toContain(
      'warn    GET https://app.example.com/w/lab/search failed, then /api/papers'
    );
    expect(lines).toContain('warn    Bearer … and …');
  });

  it('drops complete authentication fields even across spaces, quotes and line breaks', () => {
    for (const entry of [
      'Cookie: a=first; sid=danger',
      'Authorization: custom first, signature=danger',
      'password="first secret phrase"',
      '{"refresh_token":"private"}',
      "idToken: 'private token'",
      '{"client_secret": "first\\nprivate"}',
      'apiKey=first\nprivate',
      '/login#token="first secret phrase"',
    ]) {
      console.warn(entry);
    }
    expect(log().join('\n')).not.toMatch(/first|danger|private token|secret phrase|:"private"/);
  });

  it('drops sensitive paths, short credentials, base64 and objects before storing them', () => {
    console.warn(
      '/join/invite-secret /api/feeds/private /api/hooks/s/code /invitations/accept/short'
    );
    console.warn(
      'Authorization: Basic QWJj==',
      'Bearer short',
      'api_key=short',
      'abcdef0123456789abcdef0123456789'
    );
    console.warn('a+b/c+d/e+f/g+h/i+j/k+l/m==', { note: 'personal', message: 'private' });
    console.warn('/'.repeat(4000));
    seen({
      getEntries: () => [
        {
          startTime: 5,
          duration: 1,
          name: location.origin + '/api/calendar/private',
          initiatorType: 'fetch',
        },
      ],
    });
    const text = log().join('\n');
    expect(text).not.toMatch(/invite-secret|private|code|short|QWJj|abcdef|personal|k\+l/);
  });

  it('shows a redacted page address even when the log is omitted', () => {
    const before = location.href;
    try {
      history.replaceState({}, '', '/join/private?query=secret#token');
      TestBed.configureTestingModule({ providers: [provideTestApp()] });
      const reports = TestBed.inject(BugReports);
      reports.start();
      expect(reports.page()!.path).toBe('/join/…');
    } finally {
      history.replaceState({}, '', before);
    }
  });

  it('has the errors that nothing caught, unless Angular writes them itself', async () => {
    const fail = (message: string) =>
      new ErrorEvent('error', { message, error: new Error(message), cancelable: true });
    window.dispatchEvent(fail('Nobody caught this'));
    const own = (event: Event) => event.preventDefault();
    window.addEventListener('error', own);
    window.dispatchEvent(fail('Angular caught this'));
    window.removeEventListener('error', own);
    const picture = document.body.appendChild(document.createElement('img'));
    picture.dispatchEvent(new Event('error'));
    picture.remove();
    await new Promise((resolve) => setTimeout(resolve));
    const text = log().join('\n');
    expect(text).toContain('error   Error: Nobody caught this');
    expect(text).not.toContain('Angular caught this');
    expect(text).toContain("error   <img> didn't load");
  });

  it('has the requests of the page, but not its files', () => {
    const request = { startTime: 5, duration: 12.4, responseStatus: 500 };
    seen({
      getEntries: () => [
        { ...request, name: `${location.origin}/api/papers?q=flu`, initiatorType: 'fetch' },
        { ...request, name: `${location.origin}/logo.svg`, initiatorType: 'img' },
      ],
    });
    const text = log().join('\n');
    expect(text).toContain('request /api/papers 500, 12 ms');
    expect(text).not.toContain('logo.svg');
  });

  it('is short enough to send, with the newest entries', () => {
    for (let i = 0; i < 300; i++) console.warn(`${i} ${'long '.repeat(500)}`);
    const lines = log();
    expect(lines.join('\n').length).toBeLessThan(42_000);
    expect(lines.at(-1)).toMatch(/^warn {4}299 /);
  });
});
