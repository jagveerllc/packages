import { HttpHeaders, HttpResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import {
  Announcer,
  CopyField,
  ShareButton,
  ToastContainerComponent,
  ToastService,
  attachmentName,
  slugify,
} from '@jagveerllc/platform/ui';

const settle = () => new Promise((resolve) => setTimeout(resolve));

function stub(name: 'clipboard' | 'share' | 'canShare', value: unknown) {
  Object.defineProperty(navigator, name, { configurable: true, value });
}

afterEach(() => {
  for (const name of ['clipboard', 'share', 'canShare']) Reflect.deleteProperty(navigator, name);
  vi.unstubAllGlobals();
});

describe('CopyField', () => {
  async function render(writeText: () => Promise<void>, block = false) {
    stub('clipboard', { writeText });
    const fixture = TestBed.createComponent(CopyField);
    fixture.componentRef.setInput('label', 'Server URL');
    fixture.componentRef.setInput('text', 'https://app.example.com/mcp');
    fixture.componentRef.setInput('block', block);
    const root = fixture.nativeElement as HTMLElement;
    document.body.append(root);
    await fixture.whenStable();
    root.querySelector('button')!.click();
    await settle();
    await fixture.whenStable();
    return { root, fixture, said: root.querySelector('[role=status]')!.textContent };
  }

  it('copies and says so', async () => {
    const write = vi.fn(async () => undefined);
    const { root, said } = await render(write);
    expect(write).toHaveBeenCalledWith('https://app.example.com/mcp');
    expect(root.querySelector('button')!.textContent!.trim()).toBe('Copied');
    expect(said).toBe('Server URL copied to the clipboard.');
  });

  it.each([false, true])('selects the text when copying is refused (block: %s)', async (block) => {
    const { root, said } = await render(() => Promise.reject(new Error('Denied')), block);
    expect(said).toContain('The text is selected');
    if (!block) expect(document.activeElement).toBe(root.querySelector('input'));
  });

  it('hides a secret until it is shown, or has to be copied by hand', async () => {
    const { root, fixture } = await render(() => Promise.reject(new Error('Denied')));
    const field = root.querySelector('input')!;
    const press = async (id: string) => {
      root.querySelector<HTMLElement>(`[data-testid="copy-${id}"]`)!.click();
      await settle();
      await fixture.whenStable();
    };
    fixture.componentRef.setInput('secret', true);
    fixture.componentRef.setInput('hint', 'Keep it private.');
    await fixture.whenStable();
    await press('show');
    expect(field.type).toBe('password');
    expect(document.getElementById(field.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Keep it private.'
    );
    await press('show');
    expect(field.type).toBe('text');
    await press('show');
    await press('copy');
    expect(field.type).toBe('text');
  });
});

describe('ShareButton', () => {
  async function press(phone: boolean, url?: string) {
    vi.stubGlobal('matchMedia', () => ({ matches: phone }));
    const fixture = TestBed.createComponent(ShareButton);
    fixture.componentRef.setInput('title', 'Space Rocks');
    if (url) fixture.componentRef.setInput('url', url);
    await fixture.whenStable();
    fixture.nativeElement.querySelector('button').click();
    await settle();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('copies the link on a computer', async () => {
    const writeText = vi.fn(async () => undefined);
    const share = vi.fn();
    stub('clipboard', { writeText });
    stub('canShare', () => true);
    stub('share', share);
    const root = await press(false, '/games/space-rocks');
    expect(writeText).toHaveBeenCalledWith(`${location.origin}/games/space-rocks`);
    expect(root.textContent).toContain('Link copied');
    expect(share).not.toHaveBeenCalled();
  });

  it("opens a phone's own sheet, and leaves it at that when the person closes it", async () => {
    const writeText = vi.fn(async () => undefined);
    const share = vi.fn().mockRejectedValue(new DOMException('Closed', 'AbortError'));
    stub('clipboard', { writeText });
    stub('canShare', () => true);
    stub('share', share);
    await press(true);
    expect(share).toHaveBeenCalledWith({ title: 'Space Rocks', url: location.href });
    expect(writeText).not.toHaveBeenCalled();
  });

  it('has words of its own, and puts a sentence in front of the link', async () => {
    const writeText = vi.fn(async () => undefined);
    stub('clipboard', { writeText });
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const fixture = TestBed.createComponent(ShareButton);
    fixture.componentRef.setInput('title', 'Space Rocks');
    fixture.componentRef.setInput('text', 'Can you beat 8 seconds?');
    fixture.componentRef.setInput('url', '/x');
    fixture.componentRef.setInput('label', 'Challenge a friend');
    await fixture.whenStable();
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(button.textContent!.trim()).toBe('Challenge a friend');
    button.click();
    await settle();
    expect(writeText).toHaveBeenCalledWith(`Can you beat 8 seconds? ${location.origin}/x`);
  });

  it('shows the link when it can do neither', async () => {
    stub('clipboard', { writeText: () => Promise.reject(new Error('Denied')) });
    await press(false, 'https://app.example.com/x');
    expect(TestBed.inject(ToastService).toasts()[0].message).toBe(
      'Copy this link: https://app.example.com/x'
    );
  });
});

it('takes back what was just done', async () => {
  const fixture = TestBed.createComponent(ToastContainerComponent);
  const undo = vi.fn();
  TestBed.inject(ToastService).undo('Post deleted.', undo);
  await fixture.whenStable();
  fixture.nativeElement.querySelector('[data-testid="toast-undo"]').click();
  await fixture.whenStable();
  expect(undo).toHaveBeenCalledOnce();
  expect(TestBed.inject(ToastService).toasts()).toEqual([]);
});

it('announces the same words again', () => {
  vi.useFakeTimers();
  try {
    const announcer = TestBed.inject(Announcer);
    announcer.announce('Saved.');
    vi.advanceTimersByTime(100);
    expect(announcer.message()).toBe('Saved.');
    announcer.announce('Saved.');
    expect(announcer.message()).toBe('');
    vi.advanceTimersByTime(100);
    expect(announcer.message()).toBe('Saved.');
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  ['Space Rocks!', 'space-rocks'],
  ['  Éclair & Crème  ', 'eclair-creme'],
  ['日本', ''],
  ['a'.repeat(79) + ' b', 'a'.repeat(79)],
])('makes an address name from "%s"', (title, slug) => {
  expect(slugify(title)).toBe(slug);
});

it.each([
  [`attachment; filename="plan.zip"`, 'plan.zip'],
  [`attachment; filename="plan.zip"; filename*=UTF-8''pl%C3%A4n.zip`, 'plän.zip'],
  [`attachment; filename*=UTF-8''%E0%A4%A; filename=plan.zip`, 'plan.zip'],
  [`attachment; filename="../../etc/passwd"`, 'passwd'],
  ['attachment', 'export.zip'],
])('reads the file name of %s', (header, name) => {
  const response = new HttpResponse({
    headers: new HttpHeaders({ 'Content-Disposition': header }),
  });
  expect(attachmentName(response, 'export.zip')).toBe(name);
});
