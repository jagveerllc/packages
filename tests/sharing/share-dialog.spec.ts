import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ShareDialog,
  type ShareLinkChange,
  type ShareSource,
  type Sharing,
} from '@jagveerllc/platform/sharing';
import { ConfirmOutletComponent } from '@jagveerllc/platform/ui';
import { Subject, of, throwError } from 'rxjs';

const LEVELS = [
  { id: 'view', label: 'Can view' },
  { id: 'comment', label: 'Can comment' },
];
const ADA = { id: 's1', name: 'Ada Lovelace', level: 'view' };
const TEAM = { id: 's2', name: 'Engines', detail: '3 people', level: 'comment' };

@Component({
  imports: [ShareDialog, ConfirmOutletComponent],
  template: `
    @if (shown()) {
      <app-share-dialog #dialog [source]="source()" (closed)="shown.set(false)">
        <button type="button" id="own" (click)="dialog.change(publish(), told)">Publish</button>
      </app-share-dialog>
    }
    <app-confirm-outlet />
  `,
})
class Host {
  readonly shown = signal(false);
  readonly source = signal<ShareSource>(null!);
  publish = () => of('p1');
  told = (id: string) => `Published as ${id}.`;
}

/** An app that keeps its shares in memory, and tells what was asked of it. */
function app(start: Partial<Sharing> = {}, extra: Partial<ShareSource> = {}) {
  let state: Sharing = { canManage: true, entries: [ADA, TEAM], ...start };
  const asked: unknown[] = [];
  const source: ShareSource = {
    title: 'Plan',
    levels: LEVELS,
    load: () => of(state),
    find: () => of([{ id: 'u3', name: 'Grace Hopper', detail: 'Guest' }]),
    add: ({ id, name }, level) => {
      asked.push(['add', id, level]);
      state = { ...state, entries: [...state.entries, { id: 's3', name, level }] };
      return of(null);
    },
    setLevel: (entry, level) => {
      asked.push(['level', entry.id, level]);
      state = {
        ...state,
        entries: state.entries.map((e) => (e.id === entry.id ? { ...e, level } : e)),
      };
      return of(null);
    },
    remove: (entry) => {
      asked.push(['remove', entry.id]);
      state = { ...state, entries: state.entries.filter((e) => e.id !== entry.id) };
      return of(null);
    },
    setLink: (link: ShareLinkChange | null) => {
      asked.push(['link', link]);
      state = {
        ...state,
        link: link && { url: '/l/new', level: link.level || 'view', expiresAt: link.expiresAt },
      };
      return of(null);
    },
    ...extra,
  };
  return { source, asked };
}

async function render(source: ShareSource) {
  const fixture = TestBed.createComponent(Host);
  document.body.append(fixture.nativeElement);
  const host = fixture.componentInstance;
  host.source.set(source);
  host.shown.set(true);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const get = <T extends HTMLElement = HTMLElement>(selector: string) =>
    root.querySelector<T>(selector);
  const named = (name: string) =>
    Array.from(root.querySelectorAll<HTMLElement>('button, select, input')).find(
      (e) => (e.getAttribute('aria-label') ?? e.textContent?.trim()) === name
    );
  const test = (id: string) => get(`[data-testid="${id}"]`);
  return {
    host,
    root,
    get,
    named,
    test,
    stable: () => fixture.whenStable(),
    said: () => test('share-status')!.textContent,
    names: () =>
      Array.from(root.querySelectorAll('[data-testid="share-entry"] p.truncate')).map(
        (p) => p.textContent
      ),
    click: async (name: string) => {
      named(name)!.click();
      await fixture.whenStable();
    },
    confirm: async (id = 'confirm') => {
      if (id === 'confirm') test('confirm')!.click();
      else named(id)!.click();
      await fixture.whenStable();
    },
    choose: async (name: string, value: string) => {
      const select = named(name) as HTMLSelectElement;
      select.value = value;
      select.dispatchEvent(new Event('change'));
      await fixture.whenStable();
      return select;
    },
    type: async (text: string) => {
      const box = test('people-search') as HTMLInputElement;
      box.value = text;
      box.dispatchEvent(new Event('input'));
      await fixture.whenStable();
      // It asks when typing pauses.
      await vi.waitFor(() =>
        expect(test('people-status')!.textContent).not.toContain('Searching…')
      );
      await fixture.whenStable();
    },
    key: async (key: string) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      test('people-search')!.dispatchEvent(event);
      await fixture.whenStable();
    },
  };
}

describe('ShareDialog', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.querySelectorAll('body > div').forEach((element) => element.remove());
  });

  it('lists who has access, and starts in the search box', async () => {
    const page = await render(app({ note: '1 of 3 guests.' }).source);
    expect(page.get('h2')!.textContent).toContain('Share “Plan”');
    expect(page.names()).toEqual(['Ada Lovelace', 'Engines']);
    expect(page.root.textContent).toContain('3 people');
    expect(page.root.textContent).toContain('1 of 3 guests.');
    expect((page.named('Access for Engines') as HTMLSelectElement).value).toBe('comment');
    expect(document.activeElement).toBe(page.test('people-search'));
    // What the app doesn't have isn't there.
    expect(page.test('share-link')).toBeNull();
    expect(page.test('share-audience')).toBeNull();
  });

  it('adds the person found with the keyboard, at the level chosen', async () => {
    const { source, asked } = app();
    const page = await render(source);
    await page.choose('Access for the person you add', 'comment');
    await page.type('gr');
    expect(page.test('people-status')!.textContent!.trim()).toBe('');
    await page.type('grace');
    expect(page.test('people-status')!.textContent).toContain('1 found.');
    await page.key('Enter');
    expect(asked).toEqual([['add', 'u3', 'comment']]);
    expect(page.names()).toContain('Grace Hopper');
    expect(page.said()).toBe('Shared with Grace Hopper.');
    expect((page.test('people-search') as HTMLInputElement).value).toBe('');
  });

  it('keeps the search when the person was refused', async () => {
    const { source } = app({}, { add: () => throwError(() => new Error('limit')) });
    const page = await render(source);
    await page.type('grace');
    page.test('people-candidate')!.click();
    await page.stable();
    expect((page.test('people-search') as HTMLInputElement).value).toBe('grace');
    expect(page.said()).toBe('');
    // The controls work again.
    await page.key('ArrowDown');
    expect(page.test('people-search')!.getAttribute('aria-expanded')).toBe('true');
  });

  it('says what the app answers, and shows an invitation link once', async () => {
    const note = 'They can view it already, so they can comment now.';
    const page = await render(app({}, { add: () => of({ note }) }).source);
    await page.type('grace');
    await page.key('Enter');
    expect(page.said()).toBe(note);
    expect(page.get('.hint')!.textContent).toBe(note);

    page.host.source.set(app({}, { add: () => of({ link: 'https://x.test/i/1' }) }).source);
    await page.type('grace');
    await page.key('Enter');
    expect(page.test('share-pass-on')!.textContent).toContain('Send this link to Grace Hopper.');
    expect((page.test('pass-on-value') as HTMLInputElement).value).toBe('https://x.test/i/1');
    await page.choose('Access for Engines', 'view');
    expect(page.test('share-pass-on')).toBeNull();
  });

  it('says when nobody is found and when the search fails, and Escape closes the list first', async () => {
    const page = await render(app({}, { find: () => of([]) }).source);
    await page.type('grace');
    expect(page.test('people-status')!.textContent).toContain('Nobody found.');
    await page.key('Escape');
    expect(page.host.shown()).toBe(true);
    expect(page.test('people-status')!.textContent!.trim()).toBe('');
    await page.key('Escape');
    expect(page.host.shown()).toBe(false);

    TestBed.resetTestingModule();
    const broken = await render(app({}, { find: () => throwError(() => new Error()) }).source);
    await broken.type('grace');
    expect(broken.test('people-status')!.textContent).toContain('Could not search just now.');
    await broken.type('grace h');
    expect(broken.test('people-status')!.textContent).toContain('Could not search just now.');
  });

  it('changes a level, and puts the old one back when that fails', async () => {
    const { source, asked } = app();
    const page = await render(source);
    await page.choose('Access for Ada Lovelace', 'comment');
    expect(asked).toEqual([['level', 's1', 'comment']]);
    expect(page.said()).toBe('Ada Lovelace: Can comment.');

    page.host.source.set({ ...source, setLevel: () => throwError(() => new Error()) });
    await page.stable();
    const select = await page.choose('Access for Ada Lovelace', 'view');
    expect(select.value).toBe('comment');
  });

  it('makes one change at a time', async () => {
    const running = new Subject<null>();
    const { source, asked } = app({}, { setLevel: () => running });
    const page = await render(source);
    await page.choose('Access for Ada Lovelace', 'comment');
    const other = await page.choose('Access for Engines', 'view');
    expect(other.value).toBe('comment');
    expect(page.get('.dialog-body')!.getAttribute('aria-busy')).toBe('true');
    page.host.shown.set(false);
    await page.stable();
    running.complete();
    expect(asked).toEqual([]);
  });

  it('asks before it removes someone, and moves the focus on', async () => {
    const { source, asked } = app({
      entries: [ADA, { ...TEAM, removal: 'Their own shares stay.' }],
    });
    const page = await render(source);
    await page.click('Remove Engines');
    expect(page.get('[role="alertdialog"]')!.textContent).toContain('Their own shares stay.');
    await page.confirm('Cancel');
    expect(asked).toEqual([]);
    page.named('Remove Engines')!.focus();
    await page.click('Remove Engines');
    await page.confirm();
    expect(asked).toEqual([['remove', 's2']]);
    expect(page.names()).toEqual(['Ada Lovelace']);
    expect(page.said()).toBe('Engines no longer has access.');
    expect(document.activeElement).toBe(page.test('people-search'));
  });

  it('turns the link on, ends it, renews it and turns it off', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T10:00:00Z') });
    const { source, asked } = app({ link: null });
    const page = await render(source);
    await page.click('Turn on link');
    expect(asked.pop()).toEqual(['link', { level: 'view', expiresAt: null }]);
    expect((page.test('link-value') as HTMLInputElement).value).toBe(`${location.origin}/l/new`);

    await page.choose('When the link ends', '7');
    const inAWeek = new Date(Date.now() + 7 * 86_400_000).toISOString();
    expect(asked.pop()).toEqual(['link', { level: 'view', expiresAt: inAWeek }]);
    const ends = page.named('When the link ends') as HTMLSelectElement;
    expect(ends.value).toBe(inAWeek);
    expect(ends.selectedOptions[0].textContent).toMatch(/^Ends Dec 29, 2026/);

    await page.choose('When the link ends', 'date');
    const date = page.test('link-date') as HTMLInputElement;
    await page.click('Set');
    expect(asked).toEqual([]);
    date.value = '2027-01-31';
    await page.click('Set');
    expect(asked.pop()).toEqual([
      'link',
      { level: 'view', expiresAt: new Date('2027-01-31T23:59:59').toISOString() },
    ]);
    expect(page.test('link-date')).toBeNull();

    await page.choose('Access with the link', 'comment');
    expect(asked.pop()).toMatchObject(['link', { level: 'comment' }]);
    await page.click('Make a new link');
    await page.confirm();
    expect(asked.pop()).toMatchObject(['link', { level: 'comment', renew: true }]);
    await page.click('Turn off link');
    await page.confirm();
    expect(asked.pop()).toEqual(['link', null]);
    expect(page.said()).toBe('The link is off.');
  });

  it('explains a link that can’t be shown again', async () => {
    const link = { url: null, level: 'view', expiresAt: null, opened: 1 };
    const page = await render(app({ link }).source);
    expect(page.test('link-value')).toBeNull();
    expect(page.test('share-link')!.textContent).toContain('This link can’t be shown again.');
    expect(page.test('share-link')!.textContent).toContain('1 person opened it');
  });

  it('changes who can open the item at all', async () => {
    const audiences = [
      { id: 'all', label: 'Everyone in Engines', detail: 'Guests need a share.' },
      { id: 'named', label: 'Only people named here' },
    ];
    let audience = 'all';
    const { source } = app({}, { audiences, setAudience: (id) => of((audience = id)) });
    const page = await render({
      ...source,
      load: () => of({ canManage: true, entries: [], audience }),
    });
    expect(page.root.textContent).toContain('Not shared with anyone yet.');
    expect(page.root.textContent).toContain('Guests need a share.');
    await page.choose('Who can open it', 'named');
    expect(audience).toBe('named');
    expect(page.root.textContent).not.toContain('Guests need a share.');
    expect(page.said()).toBe('Only people named here can open it now.');
  });

  it('only shows who has access to someone who can’t change it', async () => {
    const link = { url: null, level: 'comment', expiresAt: null };
    const page = await render(app({ canManage: false, link }).source);
    expect(page.root.textContent).toContain('Only people who can edit this');
    expect(page.root.querySelector('select, input')).toBeNull();
    expect(page.test('share-link')!.textContent).toContain('Can comment');
    expect(page.test('share-link')!.textContent).toContain('Never ends');
    expect(page.named('Remove Ada Lovelace')).toBeUndefined();
  });

  it('offers the link and each entry only what they can have', async () => {
    const levels = [...LEVELS, { id: 'edit', label: 'Can edit' }];
    const link = { url: '/l/1', level: 'view', expiresAt: null };
    const guest = { ...ADA, id: 'g1', name: 'Grace Hopper', levels: [LEVELS[0]] };
    const entries = [{ ...ADA, levels: LEVELS }, TEAM, guest];
    const page = await render(app({ entries, link }, { levels, linkLevels: LEVELS }).source);
    const offered = (name: string) =>
      Array.from((page.named(name) as HTMLSelectElement).options).map((option) => option.value);
    expect(offered('Access for Ada Lovelace')).toEqual(['view', 'comment']);
    expect(offered('Access for Engines')).toEqual(['view', 'comment', 'edit']);
    expect(offered('Access with the link')).toEqual(['view', 'comment']);
    expect(page.named('Access for Grace Hopper')).toBeUndefined();
  });

  it('doesn’t ask for a level when there is only one', async () => {
    const page = await render(app({}, { levels: [LEVELS[0]] }).source);
    expect(page.root.querySelector('select')).toBeNull();
    expect(page.root.textContent).not.toContain('Can view');
  });

  it('has no list of people for an item that isn’t shared with single people', async () => {
    const asked: unknown[] = [];
    const page = await render({
      title: 'Plan',
      audiences: [
        { id: 'all', label: 'Everyone in Engines' },
        { id: 'public', label: 'Anyone' },
      ],
      load: () => of({ canManage: true, entries: [], audience: 'all', link: null }),
      setAudience: (id) => of(asked.push(id)),
      setLink: (link) => of(asked.push(link)),
    });
    expect(page.root.textContent).not.toContain('People with access');
    expect(page.test('people-search')).toBeNull();
    await page.choose('Who can open it', 'public');
    await page.click('Turn on link');
    expect(asked).toEqual(['public', { level: '', expiresAt: null }]);
  });

  it('runs the changes of the app’s own section, and says what the app says', async () => {
    const page = await render(app().source);
    page.get('#own')!.click();
    await page.stable();
    expect(page.said()).toBe('Published as p1.');
    await page.click('Done');
    expect(page.host.shown()).toBe(false);
  });

  it('offers another try when who has access could not be loaded', async () => {
    let fail = true;
    const { source } = app();
    const page = await render({
      ...source,
      load: () => (fail ? throwError(() => new Error()) : source.load()),
    });
    expect(page.get('[role="alert"]')!.textContent).toContain('Could not load who has access.');
    fail = false;
    page.named('Try again')!.focus();
    await page.click('Try again');
    expect(page.names()).toHaveLength(2);
    expect(document.activeElement).toBe(page.test('people-search'));
  });
});
