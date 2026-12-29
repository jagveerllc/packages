import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { BugReportDialog, BugReports } from '@jagveerllc/platform/bug-reports';
import { UserMenu } from '@jagveerllc/platform/shell';
import { StubAuthProvider, provideTestApp } from '@jagveerllc/platform/testing';
import { ToastService } from '@jagveerllc/platform/ui';

const PICTURE = 'data:image/jpeg;base64,/9j/4A==';

/** The dialog about a page, which a browser would have drawn. */
async function open(
  screenshot: Promise<string | null> = Promise.resolve(PICTURE),
  textOnlyBugReports = false,
  supportAnswersBugReports = textOnlyBugReports
) {
  TestBed.configureTestingModule({
    providers: [
      provideTestApp({
        config: { bugReports: true, textOnlyBugReports, supportAnswersBugReports },
      }),
    ],
  });
  const fixture = TestBed.createComponent(BugReportDialog);
  fixture.componentRef.setInput('page', { path: '/w/lab', log: '12:00 warn Slow', screenshot });
  const closed = vi.fn();
  fixture.componentInstance.closed.subscribe(closed);
  document.body.append(fixture.nativeElement);
  await fixture.whenStable();
  const page = fixture.nativeElement as HTMLElement;
  const http = TestBed.inject(HttpTestingController);
  const box = (id: string) => page.querySelector<HTMLInputElement>(`[data-testid="${id}"]`)!;
  const send = async (text: string) => {
    const field = page.querySelector('textarea')!;
    field.value = text;
    field.dispatchEvent(new Event('input'));
    page.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await fixture.whenStable();
    return http.expectOne('/api/bug-reports');
  };
  return { fixture, page, closed, box, send };
}

describe('BugReportDialog', () => {
  it('keeps screenshots and logs out of Support and retries the same submission', async () => {
    const { page, send } = await open(undefined, true);
    expect(page.querySelector('input, img, pre')).toBeNull();
    expect(page.textContent).not.toContain('/w/lab');
    const first = await send('Broken');
    const id = first.request.headers.get('Idempotency-Key');
    expect(id).toBeTruthy();
    expect(first.request.body).toEqual({ text: 'Broken', path: '/' });
    first.flush({}, { status: 503, statusText: 'Unavailable' });
    const retry = await send('Broken');
    expect(retry.request.headers.get('Idempotency-Key')).toBe(id);
    retry.flush({}, { status: 503, statusText: 'Unavailable' });
    const changed = await send('Different');
    expect(changed.request.headers.get('Idempotency-Key')).not.toBe(id);
    changed.flush(null);
  });

  it('says where the answer comes', async () => {
    const { page } = await open();
    expect(page.textContent).toContain('with your email address');
    TestBed.resetTestingModule();
    const support = await open(undefined, false, true);
    expect(support.page.textContent).toContain('with your account ID. They answer in Support.');
    expect(support.page.querySelector('img')).not.toBeNull();
  });

  it('sends what the person wrote with the picture and the log it shows', async () => {
    const { page, send, closed, fixture } = await open();
    expect(page.textContent).toContain('/w/lab');
    expect(page.querySelector('img')!.src).toBe(PICTURE);
    expect(page.querySelector('pre')!.textContent).toBe('12:00 warn Slow');
    const request = await send(' The list is empty. ');
    expect(request.request.body).toEqual({
      text: 'The list is empty.',
      path: '/w/lab',
      window: `${innerWidth} × ${innerHeight}, 1x`,
      language: navigator.language,
      screenshot: '/9j/4A==',
      log: '12:00 warn Slow',
    });
    request.flush(null, { status: 204, statusText: 'No Content' });
    await fixture.whenStable();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(ToastService).toasts()[0]).toMatchObject({ type: 'success' });
  });

  it('leaves out what the person unticks', async () => {
    const { page, box, send, fixture } = await open();
    box('bug-report-screenshot').click();
    box('bug-report-log').click();
    await fixture.whenStable();
    expect(page.querySelector('img, details')).toBeNull();
    expect((await send('Broken')).request.body).toMatchObject({ screenshot: null, log: null });
  });

  it('says so when the page has no picture, and sends the rest', async () => {
    const { page, send } = await open(Promise.resolve(null));
    expect(page.querySelector('[role="status"]')!.textContent).toContain('There is no picture');
    expect((await send('Broken')).request.body).toMatchObject({ screenshot: null, path: '/w/lab' });
  });

  it('keeps what the person wrote when it was not sent', async () => {
    const { page, send, closed, fixture } = await open();
    const detail = 'Your report can’t be sent right now.';
    (await send('Broken')).flush({ detail }, { status: 503, statusText: 'Unavailable' });
    await fixture.whenStable();
    expect(page.querySelector('[role="alert"]')!.textContent).toContain(detail);
    expect(page.querySelector('textarea')!.value).toBe('Broken');
    expect(closed).not.toHaveBeenCalled();
  });
});

describe('"Report a bug" in the menu', () => {
  async function menu(bugReports: boolean, auth = new StubAuthProvider().signIn()) {
    TestBed.configureTestingModule({
      providers: [provideTestApp({ auth, config: { bugReports } })],
    });
    const fixture = TestBed.createComponent(UserMenu);
    fixture.componentRef.setInput('open', true);
    await fixture.whenStable();
    return (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      '[data-testid="user-menu-bug-report"]'
    );
  }

  it('is there when the installation has an address', async () => {
    expect(await menu(false)).toBeNull();
    TestBed.resetTestingModule();
    const item = await menu(true);
    item!.click();
    const reports = TestBed.inject(BugReports);
    expect(reports.page()).toMatchObject({ path: location.pathname });
    // This test page can't be drawn.
    expect(await reports.page()!.screenshot).toBeNull();
    reports.close();
    expect(reports.page()).toBeNull();
  });

  it('is only for people who are signed in', () => {
    TestBed.configureTestingModule({
      providers: [provideTestApp({ auth: new StubAuthProvider(), config: { bugReports: true } })],
    });
    expect(TestBed.inject(BugReports).possible()).toBe(false);
  });
});
