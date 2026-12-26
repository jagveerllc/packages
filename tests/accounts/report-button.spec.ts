import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HiddenNotice, ReportButton } from '@jagveerllc/platform/accounts';
import { StubAuthProvider, type TestSettings, provideTestApp } from '@jagveerllc/platform/testing';

@Component({
  imports: [HiddenNotice, ReportButton],
  template: `
    <app-report-button heading="Report this game" kind="title" itemId="g1" />
    <app-report-button heading="Report this comment" label="Report" kind="comment" itemId="c1" />
    <app-hidden-notice>Nobody else can play it.</app-hidden-notice>
  `,
})
class Page {}

async function open(config: TestSettings = {}) {
  TestBed.configureTestingModule({
    providers: [provideTestApp({ auth: new StubAuthProvider().signIn(), config })],
  });
  const fixture = TestBed.createComponent(Page);
  await fixture.whenStable();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

describe('ReportButton', () => {
  it('opens the dialog for its own item, and closes it', async () => {
    const { fixture, el } = await open();
    const [game, comment] = el.querySelectorAll<HTMLButtonElement>('[data-testid=report]');
    expect(game!.textContent.trim()).toBe('Report this game');
    expect(comment!.textContent.trim()).toBe('Report');
    comment!.click();
    await fixture.whenStable();
    expect(el.querySelector('[role=dialog] h2')?.textContent).toBe('Report this comment');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await fixture.whenStable();
    expect(el.querySelector('[role=dialog]')).toBeNull();
  });
});

describe('HiddenNotice', () => {
  it('says what it means, and leads to the decision', async () => {
    const { el } = await open();
    const notice = el.querySelector('app-hidden-notice')!;
    expect(notice.querySelector('p')!.textContent).toBe(
      'Hidden by a moderator. Nobody else can play it.'
    );
    expect(notice.querySelector('a')!.textContent).toBe('See the decision or appeal');
    expect(notice.querySelector('a')!.href).toContain('https://account.example.com/decisions?');
  });

  it('has no link without an account center', async () => {
    const { el } = await open({ account: {} });
    expect(el.querySelector('app-hidden-notice a')).toBeNull();
  });
});
