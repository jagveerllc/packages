import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ReportDialogComponent } from '@jagveerllc/platform/accounts';
import type { InstanceLink } from '@jagveerllc/platform/config';
import {
  StubAuthProvider,
  provideStubAuth,
  provideTestApi,
  provideTestApp,
  provideTestConfig,
} from '@jagveerllc/platform/testing';
import { ToastService } from '@jagveerllc/platform/ui';

async function setup() {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideTestConfig(),
      provideStubAuth(new StubAuthProvider().signIn()),
      provideTestApi(),
    ],
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const fixture = TestBed.createComponent(ReportDialogComponent);
  // A form that isn't in the document doesn't submit.
  document.body.append(fixture.nativeElement);
  fixture.componentRef.setInput('heading', 'Report this post');
  fixture.componentRef.setInput('kind', 'post');
  fixture.componentRef.setInput('itemId', 'p1');
  const closed = vi.fn();
  fixture.componentInstance.closed.subscribe(closed);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const text = el.querySelector('textarea')!;
  return {
    el,
    text,
    fixture,
    closed,
    backend: TestBed.inject(HttpTestingController),
    toasts: () => TestBed.inject(ToastService).toasts(),
    submit: el.querySelector<HTMLButtonElement>('[type=submit]')!,
    choose: async (category: string) => {
      el.querySelector<HTMLInputElement>(`[value=${category}]`)!.click();
      await fixture.whenStable();
    },
    write: async (words: string) => {
      text.value = words;
      text.dispatchEvent(new Event('input'));
      await fixture.whenStable();
    },
    outside: () => el.querySelector<HTMLElement>('.dialog-backdrop')!.click(),
    escape: () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
  };
}

describe('ReportDialogComponent for a visitor', () => {
  async function visit(links: InstanceLink[] = []) {
    const auth = new StubAuthProvider();
    TestBed.configureTestingModule({
      providers: [provideTestApp({ auth, config: { customization: { links } } })],
    });
    const fixture = TestBed.createComponent(ReportDialogComponent);
    fixture.componentRef.setInput('heading', 'Report this comment');
    fixture.componentRef.setInput('kind', 'comment');
    fixture.componentRef.setInput('itemId', 'c 1&2');
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    await fixture.whenStable();
    return { auth, closed, fixture, el: fixture.nativeElement as HTMLElement };
  }
  const button = (el: HTMLElement, name: string) =>
    [...el.querySelectorAll('button')].find((b) => b.textContent.trim() === name)!;

  it('offers to sign in, and a copyright notice by email', async () => {
    history.replaceState(null, '', '/posts/1?token=secret');
    const app = await visit([
      { key: 'terms', label: 'Terms', url: '/terms' },
      { key: 'support', label: 'Support', url: 'mailto:help@example.com' },
    ]);
    expect(app.el.querySelector('[role=dialog] h2')?.textContent).toBe('Report this comment');
    expect(app.el.querySelector('form')).toBeNull();
    expect(app.el.querySelector<HTMLInputElement>('app-copy-field input')?.value).toBe(
      'help@example.com'
    );
    const mail = new URL(app.el.querySelector<HTMLAnchorElement>('a[href^=mailto]')!.href);
    expect(mail.pathname).toBe('help@example.com');
    expect(mail.searchParams.get('subject')).toBe('Copyright notice');
    const body = mail.searchParams.get('body')!;
    expect(body).toContain(`${location.origin}/posts/1 (comment c 1&2)`);
    expect(body).not.toContain('secret');

    const login = vi.spyOn(app.auth, 'login');
    button(app.el, 'Sign in to report').click();
    expect(login).toHaveBeenCalledTimes(1);
    button(app.el, 'Cancel').click();
    expect(app.closed).toHaveBeenCalledTimes(1);
  });

  it('offers the support page for a copyright notice when the instance has one', async () => {
    const app = await visit([
      { key: 'support', label: 'Support', url: 'https://help.example.com/' },
    ]);
    const link = app.el.querySelector<HTMLAnchorElement>('[aria-labelledby=report-notice] a')!;
    expect(link.textContent.trim()).toBe('Open the support page');
    expect(link.href).toBe('https://help.example.com/');
    expect(link.target).toBe('_blank');
    expect(app.el.querySelector('a[href^=mailto], app-copy-field')).toBeNull();
    expect(button(app.el, 'Sign in to report')).toBeTruthy();
  });

  it('only offers to sign in when the instance has no support link', async () => {
    const app = await visit();
    expect(app.el.querySelector('a, app-copy-field')).toBeNull();
    expect(button(app.el, 'Sign in to report')).toBeTruthy();
  });

  it('shows the form once the person is signed in', async () => {
    const app = await visit();
    app.auth.signIn();
    await app.fixture.whenStable();
    expect(app.el.querySelector('form')).not.toBeNull();
    expect(button(app.el, 'Sign in to report')).toBeUndefined();
  });
});

describe('ReportDialogComponent', () => {
  it('sends the report and says thanks', async () => {
    const app = await setup();
    await app.choose('harassment');
    await app.write('  Third time today ');
    app.submit.click();
    const request = app.backend.expectOne('/api/reports');
    expect(request.request.body).toEqual({
      kind: 'post',
      id: 'p1',
      category: 'harassment',
      reason: 'Third time today',
    });
    // Nothing closes or sends it twice while it is on its way.
    await app.fixture.whenStable();
    app.submit.click();
    app.escape();
    expect(app.closed).not.toHaveBeenCalled();

    request.flush(null, { status: 204, statusText: 'No Content' });
    expect(app.closed).toHaveBeenCalledTimes(1);
    expect(app.toasts()).toMatchObject([{ type: 'success' }]);
  });

  it('needs a category, and words for something else', async () => {
    const app = await setup();
    app.submit.click();
    await app.choose('other');
    app.submit.click();
    app.backend.expectNone('/api/reports');

    await app.choose('spam');
    app.submit.click();
    expect(app.backend.expectOne('/api/reports').request.body).toMatchObject({
      reason: null,
    });
  });

  it('keeps what the person wrote when the report cannot be sent', async () => {
    const app = await setup();
    await app.choose('other');
    await app.write('It is my photo');
    app.submit.focus();
    app.submit.click();
    app.backend.expectOne('/api/reports').flush(
      {
        code: 'accounts-unavailable',
        detail: 'Your report can’t be sent right now.',
      },
      { status: 503, statusText: 'Unavailable' }
    );
    await app.fixture.whenStable();

    expect(app.el.querySelector('[role=alert]')?.textContent).toContain('can’t be sent right now');
    expect(app.text.value).toBe('It is my photo');
    expect(document.activeElement).toBe(app.submit);
    expect(app.toasts()).toEqual([]);
    app.outside();
    expect(app.closed).not.toHaveBeenCalled();
    app.escape();
    expect(app.closed).toHaveBeenCalledTimes(1);
  });

  it('sends it even when the person leaves the page', async () => {
    const app = await setup();
    await app.choose('spam');
    app.submit.click();
    app.fixture.destroy();
    app.backend.expectOne('/api/reports').flush(null, { status: 204, statusText: 'No Content' });
    expect(app.toasts()).toMatchObject([{ type: 'success' }]);
    expect(app.closed).not.toHaveBeenCalled();
  });
});
