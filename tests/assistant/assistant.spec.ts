import { Component, signal, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Assistant, type AssistantTurn, TurnDetails } from '@jagveerllc/platform/assistant';
import { provideTestApp } from '@jagveerllc/platform/testing';

interface Turn extends AssistantTurn {
  code?: string;
}

@Component({
  imports: [Assistant, TurnDetails],
  template: `<app-assistant
    [turns]="turns()"
    [maxLength]="100"
    [canAsk]="canAsk()"
    [suggestions]="['Add gravity', 'Slow it down']"
    [(draft)]="draft"
    (ask)="log('ask ' + $event)"
    (stop)="log('stop')"
    (retry)="log('retry ' + $event.id)"
    (restart)="log('restart')"
  >
    <p assistantIntro>Ask for a change.</p>
    <p assistantContext>About this simulation</p>
    <ng-template [appTurnDetails]="turns()" let-turn let-last="last">
      @if (turn.code) {
        <pre>{{ turn.code }}{{ last ? ' (last)' : '' }}</pre>
      }
    </ng-template>
  </app-assistant>`,
})
class Host {
  readonly assistant = viewChild.required(Assistant);
  readonly turns = signal<Turn[]>([]);
  readonly canAsk = signal(true);
  readonly draft = signal('');
  readonly events: string[] = [];
  log(event: string): void {
    this.events.push(event);
  }
}

async function show(turns: Turn[] = []) {
  TestBed.configureTestingModule({ providers: [provideTestApp(), provideRouter([])] });
  const fixture = TestBed.createComponent(Host);
  const host = fixture.componentInstance;
  host.turns.set(turns);
  document.body.append(fixture.nativeElement);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const all = (id: string) => [...root.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
  return {
    fixture,
    host,
    root,
    all,
    get: (id: string) => all(id)[0],
    input: () => all('assistant-input')[0] as HTMLTextAreaElement,
    status: () => root.querySelector('[role=status]')!.textContent,
    async set(next: Turn[]) {
      host.turns.set(next);
      await fixture.whenStable();
    },
    async type(text: string) {
      this.input().value = text;
      this.input().dispatchEvent(new Event('input'));
      await fixture.whenStable();
    },
    async press(key: string, more: KeyboardEventInit = {}) {
      const event = new KeyboardEvent('keydown', { key, cancelable: true, ...more });
      this.input().dispatchEvent(event);
      await fixture.whenStable();
      return event.defaultPrevented;
    },
    async click(id: string) {
      all(id)[0].click();
      await fixture.whenStable();
    },
  };
}

const done: Turn = { id: 1, question: 'Why?', state: 'done', answer: 'Because **so**.' };

describe('Assistant', () => {
  afterEach(() => document.body.replaceChildren());

  it('starts with an intro and suggestions, which go into the box to be changed first', async () => {
    const page = await show();
    expect(page.root.textContent).toContain('Ask for a change.');
    expect(page.all('assistant-suggestion').map((x) => x.textContent.trim())).toEqual([
      'Add gravity',
      'Slow it down',
    ]);
    expect(page.get('assistant-restart')).toBeUndefined();
    await page.click('assistant-suggestion');
    expect(page.host.draft()).toBe('Add gravity');
    expect(page.input().value).toBe('Add gravity');
    expect(document.activeElement).toBe(page.input());
    expect(page.all('assistant-suggestion')).toEqual([]);
    expect(page.host.events).toEqual([]);
  });

  it('asks with Enter, and not with an empty box, a new line or an unfinished word', async () => {
    const page = await show();
    await page.type('   ');
    expect((page.get('assistant-send') as HTMLButtonElement).disabled).toBe(true);
    await page.press('Enter');
    await page.type(' What now? ');
    expect(await page.press('Enter', { shiftKey: true })).toBe(false);
    expect(await page.press('Enter', { isComposing: true })).toBe(false);
    expect(page.host.events).toEqual([]);
    expect(await page.press('Enter')).toBe(true);
    expect(page.host.events).toEqual(['ask What now?']);
    expect(page.input().value).toBe('');
  });

  it('takes no second question while it works, but keeps what is typed', async () => {
    const page = await show([{ ...done, state: 'running' }]);
    await page.type('And then?');
    await page.press('Enter');
    expect(page.host.events).toEqual([]);
    expect(page.get('assistant-send')).toBeUndefined();
    expect(page.get('assistant-restart')).toBeUndefined();
    await page.click('assistant-stop');
    expect(page.host.events).toEqual(['stop']);
    expect(document.activeElement).toBe(page.input());
    await page.set([{ ...done, state: 'stopped' }]);
    expect(page.input().value).toBe('And then?');
    expect(page.get('assistant-turn').textContent).toContain('Stopped.');
    await page.click('assistant-restart');
    expect(page.host.events).toEqual(['stop', 'restart']);
  });

  it('shows the steps while they happen, and folds them away behind the answer', async () => {
    const steps = [
      { label: 'Read the code' },
      { label: 'Ran it', state: 'failed' as const },
      { label: 'Running it again', state: 'running' as const },
    ];
    const page = await show([{ ...done, answer: null, state: 'running', steps }]);
    const list = page.get('assistant-steps') as HTMLDetailsElement;
    const states = () => [...list.querySelectorAll('li .sr-only')].map((x) => x.textContent.trim());
    expect(list.open).toBe(true);
    expect(states()).toEqual(['Done:', 'Not finished:', 'Under way:']);
    expect(page.status()).toBe('Working…');
    expect(page.get('assistant-log').getAttribute('aria-busy')).toBe('true');

    await page.set([{ ...done, state: 'stopped', steps }]);
    expect(states()).toEqual(['Done:', 'Not finished:', 'Not finished:']);

    await page.set([{ ...done, steps }]);
    expect(list.open).toBe(false);
    expect(list.querySelector('summary')!.textContent.trim()).toBe('3 steps');
    expect(page.status()).toBe('The answer is ready.');
    expect(page.get('assistant-log').getAttribute('aria-busy')).toBe('false');
  });

  it('draws answers as Markdown, with links only to what the app allows', async () => {
    const answer = 'See **this**: [one](https://example.com/1) [two](https://evil.example)';
    const page = await show([{ ...done, answer, allowedLinks: ['https://example.com/1'] }]);
    const shown = page.get('assistant-answer');
    expect(shown.querySelector('strong')!.textContent).toBe('this');
    expect([...shown.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['one']);
    await page.set([{ ...done, answer }]);
    expect(page.root.querySelectorAll('[data-testid=assistant-answer] a')).toHaveLength(0);
  });

  it('lists the sources in order, with pages of the app and addresses elsewhere', async () => {
    const page = await show([
      {
        ...done,
        sources: [
          { label: 'Runbook', link: ['/w', 'ada'], queryParams: { block: 7 }, quote: 'On Friday' },
          { label: 'Paper', href: 'https://example.com/paper', unverified: true },
          { label: 'A note' },
        ],
      },
    ]);
    const items = [...page.get('assistant-sources').querySelectorAll('li')];
    const links = items.map((x) => x.querySelector('a')?.getAttribute('href'));
    expect(links).toEqual(['/w/ada?block=7', 'https://example.com/paper', undefined]);
    expect(items[0].querySelector('blockquote')!.textContent.trim()).toBe('On Friday');
    expect(items[1].textContent).toContain('Quote not found');
  });

  it('says why a turn failed, and asks only the last one again', async () => {
    const failed: Turn = {
      id: 1,
      question: 'Why?',
      state: 'failed',
      error: 'All usage is used.',
      links: [{ label: 'View usage', href: 'https://accounts.example/usage' }],
    };
    const page = await show([failed]);
    const alert = page.root.querySelector('[role=alert]')!;
    expect(alert.textContent).toContain('All usage is used.');
    expect(alert.querySelector('a')!.getAttribute('href')).toBe('https://accounts.example/usage');
    await page.click('assistant-retry');
    expect(page.host.events).toEqual(['retry 1']);
    await page.set([failed, { ...done, id: 2 }]);
    expect(page.get('assistant-retry')).toBeUndefined();
    await page.set([{ ...failed, error: null, links: [] }]);
    expect(page.root.querySelector('[role=alert] p')!.textContent).toBe(
      'The answer couldn’t be finished.'
    );
  });

  it('shows what the app adds to a turn', async () => {
    const page = await show([
      { ...done, code: 'x = 1' },
      { ...done, id: 2, code: 'x = 2' },
    ]);
    const added = [...page.root.querySelectorAll('pre')].map((x) => x.textContent);
    expect(added).toEqual(['x = 1', 'x = 2 (last)']);
  });

  it('follows the end of the conversation until the person scrolls up', async () => {
    const page = await show([done]);
    const log = page.get('assistant-log');
    let height = 1000;
    Object.defineProperty(log, 'scrollHeight', { get: () => height });
    Object.defineProperty(log, 'clientHeight', { get: () => 200 });
    const answer = (text: string) => page.set([{ ...done, state: 'running', answer: text }]);
    await answer('a');
    expect(log.scrollTop).toBe(1000);

    log.scrollTop = 300;
    log.dispatchEvent(new Event('scroll'));
    height = 1200;
    await answer('ab');
    expect(log.scrollTop).toBe(300);

    // A question of their own brings them back.
    await page.set([{ ...done, answer: 'ab' }]);
    await page.type('More');
    await page.press('Enter');
    await page.set([
      { ...done, answer: 'ab' },
      { id: 2, question: 'More', state: 'running' },
    ]);
    expect(log.scrollTop).toBe(1200);
  });

  it('counts what is left near the limit, and can be there to read only', async () => {
    const page = await show([done]);
    expect(page.input().maxLength).toBe(100);
    await page.type('x'.repeat(90));
    expect(page.root.textContent).not.toContain('left');
    await page.type('x'.repeat(99));
    expect(page.root.textContent).toContain('1 character left');
    page.host.canAsk.set(false);
    await page.fixture.whenStable();
    expect(page.root.querySelector('form')).toBeNull();
    expect(page.get('assistant-turn')).toBeDefined();
  });
});
