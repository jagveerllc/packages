import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import {
  CommandPalette,
  Palette,
  PaletteButton,
  type PaletteGroup,
  type PaletteSource,
  rankBy,
} from '@jagveerllc/platform/palette';
import { settingsPages } from '@jagveerllc/platform/settings';
import { Workspaces } from '@jagveerllc/platform/shell';
import { StubAuthProvider, provideTestApp, testWorkspace } from '@jagveerllc/platform/testing';
import { Subject, of, throwError } from 'rxjs';

@Component({ template: '' })
class Page {}

interface Found {
  plans: string[];
  people: string[];
}

/** One group per question. */
const byQuestion = (_query: string, found: Partial<Found> | null): PaletteGroup[] =>
  (['plans', 'people'] as const).map((name) => ({
    name,
    items: (found?.[name] ?? []).map((label) => ({ key: label, label })),
  }));

const NAV = [
  { label: 'Home', link: ['/w', 'ada'], keywords: 'start' },
  { label: 'Stories', link: ['/w', 'ada', 'stories'] },
  { label: 'Sources', link: ['/w', 'ada', 'sources'] },
];

@Component({
  imports: [CommandPalette, PaletteButton],
  template: `
    <button type="button" id="opener">Open</button>
    <app-palette-button />
    <input id="field" />
    @if (dialog()) {
      <div role="dialog" aria-modal="true"></div>
    }
    <app-command-palette [nav]="nav" [source]="source()" />
  `,
})
class Host {
  readonly nav = NAV;
  readonly dialog = signal(false);
  readonly source = signal<PaletteSource<Found> | undefined>(undefined);
}

async function render(source?: PaletteSource<Found>, signedIn = true) {
  const auth = new StubAuthProvider();
  TestBed.configureTestingModule({
    providers: [
      provideTestApp({
        auth: signedIn ? auth.signIn() : auth,
        config: { customization: { navigation: { hidden: ['sources'] } } },
      }),
      provideRouter([
        settingsPages([
          {
            path: 'settings/api-keys',
            title: 'API keys',
            component: Page,
            data: { keywords: 'mcp token' },
          },
        ]),
        { path: '**', component: Page },
      ]),
    ],
  });
  const workspaces = TestBed.inject(Workspaces);
  workspaces.setWorkspaces([
    testWorkspace({ name: 'Ada', slug: 'ada' }),
    testWorkspace({ name: 'Engines', slug: 'engines', kind: 'Team' }),
  ]);
  workspaces.select('ada');
  const fixture = TestBed.createComponent(Host);
  document.body.append(fixture.nativeElement);
  fixture.componentInstance.source.set(source);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const box = () => root.querySelector<HTMLInputElement>('[data-testid="palette-input"]');
  const key = async (name: string, init: KeyboardEventInit = {}, target?: Element) => {
    const event = new KeyboardEvent('keydown', {
      key: name,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    (target ?? box() ?? document.body).dispatchEvent(event);
    await fixture.whenStable();
    return event;
  };
  return {
    host: fixture.componentInstance,
    palette: TestBed.inject(Palette),
    router: TestBed.inject(Router),
    root,
    box,
    key,
    stable: () => fixture.whenStable(),
    type: async (text: string) => {
      box()!.value = text;
      box()!.dispatchEvent(new Event('input'));
      await fixture.whenStable();
    },
    labels: () =>
      Array.from(root.querySelectorAll('[role="option"]')).map((o) =>
        o.querySelector('span')!.textContent!.trim()
      ),
    groupNames: () =>
      Array.from(root.querySelectorAll('.menu-label')).map((g) => g.textContent!.trim()),
    active: () =>
      root.querySelector('[role="option"][aria-selected="true"] span')?.textContent!.trim(),
    status: () => root.querySelector('[role="status"].sr-only')!.textContent,
    open: () => key('k', { ctrlKey: true }),
  };
}

describe('CommandPalette', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.querySelectorAll('body > div').forEach((element) => element.remove());
  });

  it('opens on Ctrl+K with the pages this instance shows, and closes on it again', async () => {
    const page = await render();
    const event = await page.open();
    expect(event.defaultPrevented).toBe(true);
    expect(page.labels()).toEqual(['Home', 'Stories', 'Keyboard shortcuts']);
    expect(document.activeElement).toBe(page.box());
    expect(page.status()).toBe('3 results.');
    await page.open();
    expect(page.box()).toBeNull();
  });

  it('stays shut for a signed-out visitor, over a dialog, and when an editor took the key', async () => {
    const page = await render(undefined, false);
    await page.open();
    expect(page.box()).toBeNull();

    TestBed.resetTestingModule();
    const signedIn = await render();
    signedIn.host.dialog.set(true);
    await signedIn.stable();
    await signedIn.open();
    expect(signedIn.box()).toBeNull();
    signedIn.host.dialog.set(false);
    await signedIn.stable();
    const editor = signedIn.root.querySelector('#field')!;
    editor.addEventListener('keydown', (e) => e.preventDefault());
    await signedIn.key('k', { ctrlKey: true }, editor);
    expect(signedIn.box()).toBeNull();
  });

  it('finds pages by other words, and other workspaces only by name', async () => {
    const page = await render();
    await page.open();
    await page.type('start');
    expect(page.labels()).toEqual(['Home']);
    await page.type('eng');
    expect(page.labels()).toEqual(['Switch to Engines']);
    await page.key('Enter');
    await vi.waitFor(() => expect(page.router.url).toBe('/w/engines'));
    expect(page.box()).toBeNull();
  });

  it('finds each page of the settings by its name and by other words', async () => {
    const page = await render();
    await page.open();
    await page.type('settings');
    expect(page.labels()).toEqual(['General', 'API keys']);
    await page.type('token');
    expect(page.labels()).toEqual(['API keys']);
  });

  it('goes round the options with the arrow keys and opens the one it is on', async () => {
    const page = await render();
    await page.open();
    expect(page.active()).toBe('Home');
    await page.key('ArrowUp');
    expect(page.active()).toBe('Keyboard shortcuts');
    await page.key('ArrowDown');
    await page.key('ArrowDown');
    expect(page.active()).toBe('Stories');
    expect(page.box()!.getAttribute('aria-activedescendant')).toBe('palette-option-1');
    await page.key('Enter');
    await vi.waitFor(() => expect(page.router.url).toBe('/w/ada/stories'));
  });

  it('puts the app’s groups around its own and follows the signals they read', async () => {
    const opened = vi.fn();
    const recent = signal<string[]>([]);
    const page = await render({
      opened,
      groups: (query): PaletteGroup[] => [
        { name: 'Recent', items: recent().map((label) => ({ key: label, label, run: () => {} })) },
        { name: 'More', last: true, items: [{ key: 'all', label: `All of “${query}”` }] },
      ],
    });
    await page.open();
    expect(opened).toHaveBeenCalledOnce();
    expect(page.groupNames()).toEqual(['Go to', 'Help', 'More']);
    recent.set(['Plan']);
    await page.stable();
    expect(page.groupNames()).toEqual(['Recent', 'Go to', 'Help', 'More']);
  });

  it('asks the server when typing pauses, and never shows an answer to another question', async () => {
    const answers: Record<string, Subject<string[]>> = {};
    const find = vi.fn((query: string) => ({
      plans: (answers[query] = new Subject<string[]>()),
      people: of([]),
    }));
    const page = await render({ find, groups: byQuestion });
    await page.open();
    await page.type('p');
    await new Promise((done) => setTimeout(done, 200));
    expect(find).not.toHaveBeenCalled();
    await page.type('pl');
    await page.type('pla');
    expect(page.status()).toBe('Searching…');
    await vi.waitFor(() => expect(find).toHaveBeenCalledExactlyOnceWith('pla'));
    await page.type('plan');
    answers['pla'].next(['Old']);
    await page.stable();
    expect(page.labels()).toEqual([]);
    await vi.waitFor(() => expect(find).toHaveBeenCalledWith('plan'));
    answers['plan'].next(['Plan']);
    await page.stable();
    expect(page.labels()).toEqual(['Plan']);
    expect(page.status()).toBe('1 result.');
  });

  it('never shows in one workspace what was asked in another', async () => {
    const answers: Subject<string[]>[] = [];
    const page = await render({
      find: () => {
        answers.push(new Subject<string[]>());
        return { plans: answers.at(-1)!, people: of([]) };
      },
      groups: byQuestion,
    });
    await page.open();
    await page.type('plan');
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    page.palette.close();
    TestBed.inject(Workspaces).select('engines');
    await page.stable();
    answers[0].next(['Of Ada']);
    page.palette.open('plan');
    await page.stable();
    expect(page.labels()).toEqual([]);
    expect(page.status()).toBe('Searching…');
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[1].next(['Of Engines']);
    await page.stable();
    expect(page.labels()).toEqual(['Of Engines']);
  });

  it('says that nothing matches', async () => {
    const page = await render({
      find: () => ({ plans: of([]), people: of([]) }),
      groups: byQuestion,
    });
    await page.open();
    await page.type('zebra');
    await vi.waitFor(async () => {
      await page.stable();
      expect(page.root.textContent).toContain('Nothing matches “zebra”.');
    });
    expect(page.status()).toBe('No results.');
  });

  it('shows what was found when another question failed, and says that something is missing', async () => {
    const off = () => throwError(() => new Error('off'));
    const page = await render({
      find: (query) => ({
        plans: query === 'plan' ? of(['Plan']) : off(),
        people: off(),
      }),
      groups: byQuestion,
    });
    await page.open();
    await page.type('plan');
    await vi.waitFor(async () => {
      await page.stable();
      expect(page.labels()).toEqual(['Plan']);
    });
    expect(page.root.querySelector('[data-testid="palette-incomplete"]')!.textContent!.trim()).toBe(
      "Some results couldn't be loaded."
    );
    expect(page.status()).toBe("1 result. Some results couldn't be loaded.");

    await page.type('zebra');
    await vi.waitFor(async () => {
      await page.stable();
      expect(page.root.querySelector('[data-testid="palette-empty"]')!.textContent!.trim()).toBe(
        "Some results couldn't be loaded."
      );
    });
    expect(page.status()).toBe("No results. Some results couldn't be loaded.");
  });

  it('goes on working when the app can’t ask', async () => {
    let ready = false;
    const page = await render({
      find: () => {
        if (!ready) throw new Error('no workspace');
        return { plans: of(['Plan']), people: of([]) };
      },
      groups: byQuestion,
    });
    await page.open();
    await page.type('pla');
    await vi.waitFor(() => expect(page.status()).toContain("couldn't be loaded"));
    ready = true;
    await page.type('plan');
    await vi.waitFor(async () => {
      await page.stable();
      expect(page.labels()).toEqual(['Plan']);
    });
  });

  it('keeps the option someone moved to when more results arrive above it', async () => {
    const more = signal<string[]>([]);
    const page = await render({
      groups: (query) => [
        {
          name: 'Found',
          items: rankBy(more(), (label) => label, query).map((label) => ({ key: label, label })),
        },
      ],
    });
    await page.open();
    await page.key('ArrowDown');
    expect(page.active()).toBe('Stories');
    more.set(['One', 'Two']);
    await page.stable();
    expect(page.active()).toBe('Stories');
  });

  it('runs a command once the focus is back where it was', async () => {
    let focused: Element | null = null;
    const page = await render({
      groups: () => [
        {
          name: 'Actions',
          items: [{ key: 'new', label: 'New', run: () => (focused = document.activeElement) }],
        },
      ],
    });
    const opener = page.root.querySelector<HTMLElement>('#opener')!;
    opener.focus();
    await page.open();
    await page.key('Enter');
    await vi.waitFor(() => expect(focused).toBe(opener));
  });

  it('opens from its button, which only people who are signed in see', async () => {
    const page = await render();
    page.root.querySelector<HTMLElement>('[data-testid="open-palette"]')!.click();
    await page.stable();
    expect(page.box()).not.toBeNull();

    TestBed.resetTestingModule();
    const visitor = await render(undefined, false);
    expect(visitor.root.querySelector('[data-testid="open-palette"]')).toBeNull();
  });

  it('opens with a text from anywhere', async () => {
    const page = await render();
    page.palette.open('stor');
    await page.stable();
    expect(page.box()!.value).toBe('stor');
    expect(page.labels()).toEqual(['Stories']);
    await page.key('Escape');
    expect(page.box()).toBeNull();
  });

  it('closes on Escape wherever the focus is, and from its button', async () => {
    const page = await render();
    await page.open();
    await page.key('Escape', {}, document.body);
    expect(page.box()).toBeNull();
    await page.open();
    page.root.querySelector<HTMLElement>('[data-testid="palette-close"]')!.click();
    await page.stable();
    expect(page.box()).toBeNull();
  });

  it('shows the keyboard shortcuts on “?”, but not in a text field', async () => {
    const page = await render();
    await page.key('?', {}, page.root.querySelector('#field')!);
    expect(page.root.querySelector('[data-testid="shortcuts-dialog"]')).toBeNull();
    await page.key('?');
    const dialog = page.root.querySelector('[data-testid="shortcuts-dialog"]')!;
    expect(dialog.querySelector('[aria-label="Control K"]')).not.toBeNull();
    await page.key('Escape', {}, dialog);
    expect(page.root.querySelector('[data-testid="shortcuts-dialog"]')).toBeNull();
    await page.open();
    await page.type('?');
    expect(page.root.querySelector('[data-testid="shortcuts-dialog"]')).not.toBeNull();
  });

  it('has a switch that turns every single key off, and keeps to it', async () => {
    try {
      const page = await render();
      await page.key('?');
      const choice = () =>
        page.root.querySelector<HTMLInputElement>('[data-testid="single-keys"]')!;
      expect(choice().checked).toBe(true);
      expect(document.activeElement).not.toBe(choice());
      choice().click();
      await page.key('Escape', {}, choice());
      await page.key('?');
      expect(choice()).toBeNull();
      // The next visit too, and the list is still there to turn them on again.
      TestBed.resetTestingModule();
      const later = await render();
      await later.key('?');
      expect(later.root.querySelector('[data-testid="shortcuts-dialog"]')).toBeNull();
      await later.open();
      await later.type('keyboard');
      await later.key('Enter');
      const off = later.root.querySelector<HTMLInputElement>('[data-testid="single-keys"]')!;
      expect(off.checked).toBe(false);
      off.click();
      await later.key('Escape', {}, off);
      await later.key('?');
      expect(later.root.querySelector('[data-testid="shortcuts-dialog"]')).not.toBeNull();
    } finally {
      localStorage.clear();
    }
  });
});
