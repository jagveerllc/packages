import {
  Component,
  DOCUMENT,
  type ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { AuthService } from '@jagveerllc/platform/auth';
import { PLATFORM_CONFIG } from '@jagveerllc/platform/config';
import { type NavItem, SettingsLinks, Workspaces, shownPages } from '@jagveerllc/platform/shell';
import { DialogFocusDirective } from '@jagveerllc/platform/ui';
import {
  EMPTY,
  type Observable,
  type ObservableInput,
  Subject,
  catchError,
  from,
  last,
  map,
  merge,
  of,
  switchMap,
  take,
  tap,
  timer,
} from 'rxjs';
import { rankBy } from './match';
import { Palette, type PaletteGroup, type PaletteItem, type PaletteSource } from './palette';
import { paletteShortcuts, type ShortcutGroup, isApplePlatform, isPaletteKey } from './shortcuts';
import { ShortcutsDialog } from './shortcuts-dialog';
import { SingleKeys } from './single-keys';
import { paletteWords } from './words';

interface Found {
  query: string;
  /** The answers that came, by the names the app gave the questions. */
  answers: object;
  incomplete: boolean;
}

const PAUSE_MS = 150;
/** The server is asked from this many characters on. */
const MIN_LOOKUP = 2;

const PAGE = 'M13.5 4.5L21 12m0 0l-7.5 7.5M21 12H3';
const SWITCH = 'M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5';
const KEYBOARD =
  'M6.75 7.5l3 2.25-3 2.25m4.5 0h3m-9 8.25h13.5A2.25 2.25 0 0021 18V6a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 6v12a2.25 2.25 0 002.25 2.25z';

/**
 * One box, on Ctrl+K or ⌘K, that finds pages, other workspaces, the app's own content and what the app can do. "?"
 * shows the keyboard shortcuts. Put it into the app's layout once:
 *
 * `<app-command-palette [nav]="nav()" [source]="palette" />`
 *
 * It is a combobox over a grouped listbox. The focus stays in the box, the arrow keys go through the options, and a
 * status line says how many there are. An editor's own Ctrl+K comes first, and neither key opens it over a dialog.
 */
@Component({
  selector: 'app-command-palette',
  imports: [DialogFocusDirective, ShortcutsDialog],
  host: { '(document:keydown)': 'onDocumentKey($event)' },
  styles: `
    /* Near the top, so the list grows downwards as results arrive. */
    .backdrop {
      align-items: flex-start;
      padding: 0.5rem;
    }
    .panel {
      max-width: 40rem;
      border-radius: 1rem;
    }
    .results {
      max-height: min(26rem, 60dvh);
      overflow-y: auto;
      overscroll-behavior: contain;
    }
    @media (min-width: 640px) {
      .backdrop {
        padding-top: 12vh;
      }
    }
  `,
  template: `
    @switch (palette.view()) {
      @case ('palette') {
        <div class="dialog-backdrop backdrop" (click)="palette.close()">
          <div
            appDialogFocus
            (escaped)="palette.close()"
            class="dialog panel overflow-hidden"
            role="dialog"
            aria-modal="true"
            [attr.aria-label]="words.title"
            (click)="$event.stopPropagation()"
            data-testid="command-palette"
          >
            <div class="flex items-center gap-3 border-b border-line px-4">
              <svg
                class="size-4 shrink-0 text-fg-3"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                stroke-width="1.8"
                aria-hidden="true"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z"
                />
              </svg>
              <input
                autofocus
                type="text"
                class="h-13 min-w-0 flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-fg-3"
                role="combobox"
                aria-expanded="true"
                aria-controls="palette-listbox"
                aria-autocomplete="list"
                [attr.aria-label]="words.title"
                [attr.aria-activedescendant]="activeId()"
                [placeholder]="words.placeholder"
                autocomplete="off"
                spellcheck="false"
                maxlength="200"
                [value]="text()"
                (input)="onInput($any($event.target).value)"
                (keydown)="onInputKey($event)"
                data-testid="palette-input"
              />
              <!-- A phone has no Escape key. -->
              <button
                type="button"
                class="shrink-0 text-sm text-fg-3 max-sm:py-2 sm:kbd"
                (click)="palette.close()"
                data-testid="palette-close"
              >
                <span class="sm:sr-only">{{ words.close }}</span>
                <span class="max-sm:hidden" i18n>Esc</span>
              </button>
            </div>

            <div
              #results
              class="results p-2"
              id="palette-listbox"
              role="listbox"
              [attr.aria-label]="words.results"
              [attr.hidden]="count() === 0 ? '' : null"
            >
              @for (group of groups(); track group.name) {
                <div
                  role="group"
                  [attr.aria-labelledby]="'palette-group-' + $index"
                  class="mb-1 last:mb-0"
                >
                  <div class="menu-label" role="presentation" [id]="'palette-group-' + $index">
                    {{ group.name }}
                  </div>
                  @for (entry of group.items; track entry.item.key) {
                    <div
                      role="option"
                      [id]="'palette-option-' + entry.index"
                      [attr.aria-selected]="entry.index === activeIndex()"
                      class="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm text-fg-2 aria-selected:menu-item-active"
                      (mousemove)="activeKey.set(entry.item.key)"
                      (mousedown)="$event.preventDefault()"
                      (click)="choose(entry.item)"
                      data-testid="palette-option"
                      [attr.data-key]="entry.item.key"
                    >
                      <svg
                        class="size-4 shrink-0 text-fg-3"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        stroke-width="1.6"
                        aria-hidden="true"
                      >
                        <path
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          [attr.d]="entry.item.icon ?? pageIcon"
                        />
                      </svg>
                      <span class="min-w-0 flex-1 truncate">{{ entry.item.label }}</span>
                      @if (entry.item.detail) {
                        <span class="max-w-[45%] shrink-0 truncate text-xs text-fg-3">{{
                          entry.item.detail
                        }}</span>
                      }
                    </div>
                  }
                </div>
              }
            </div>
            @if (count() === 0) {
              <p class="px-5 py-8 text-center text-sm text-fg-3" data-testid="palette-empty">
                {{
                  searching()
                    ? words.searching
                    : incomplete()
                      ? words.incomplete
                      : words.nothing(query())
                }}
              </p>
            } @else if (incomplete()) {
              <p class="px-5 pb-3 text-xs text-fg-3" data-testid="palette-incomplete">
                {{ words.incomplete }}
              </p>
            }
            <p class="sr-only" role="status">{{ status() }}</p>
            <p
              class="hidden items-center gap-3 border-t border-line px-4 py-2 text-xs text-fg-3 sm:flex"
              aria-hidden="true"
            >
              <span><kbd class="kbd">↑</kbd> <kbd class="kbd">↓</kbd> {{ words.toMove }}</span>
              <span><kbd class="kbd" i18n>Enter</kbd> {{ words.toOpen }}</span>
              <span class="ml-auto"><kbd class="kbd">?</kbd> {{ words.forShortcuts }}</span>
            </p>
          </div>
        </div>
      }
      @case ('shortcuts') {
        <app-shortcuts-dialog [groups]="shortcuts()" (closed)="palette.close()" />
      }
    }
  `,
})
export class CommandPalette {
  protected readonly palette = inject(Palette);
  private readonly auth = inject(AuthService);
  private readonly config = inject(PLATFORM_CONFIG);
  private readonly workspaces = inject(Workspaces);
  private readonly settings = inject(SettingsLinks);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly singleKeys = inject(SingleKeys);
  private readonly results = viewChild<ElementRef<HTMLElement>>('results');

  /** The pages of the app bar. */
  readonly nav = input.required<readonly NavItem[]>();
  /** The app's content and commands. What `find` answers is between the app's two functions. */
  readonly source = input<PaletteSource<any>>();
  /** What "?" lists. {@link paletteShortcuts} has the palette's own. */
  readonly shortcuts = input<readonly ShortcutGroup[]>(paletteShortcuts());
  protected readonly words = paletteWords();

  protected readonly pageIcon = PAGE;
  private readonly apple = isApplePlatform();

  protected readonly text = signal('');
  protected readonly query = computed(() => this.text().trim());
  protected readonly searching = signal(false);
  /** The option the person moved to. Its key, so that results which arrive later don't move it. */
  protected readonly activeKey = signal<string | null>(null);
  private readonly found = signal<Found | null>(null);
  private readonly current = computed(() => {
    const found = this.found();
    return found?.query === this.query() ? found : null;
  });
  protected readonly incomplete = computed(() => this.current()?.incomplete ?? false);
  private readonly lookups = new Subject<string>();
  private readonly slug = computed(() => this.workspaces.current()?.slug ?? null);

  protected readonly groups = computed(() => {
    if (this.palette.view() !== 'palette') return [];
    const query = this.query();
    const own = this.source()?.groups(query, this.current()?.answers ?? null) ?? [];
    let index = 0;
    return [...own.filter((g) => !g.last), ...this.common(query), ...own.filter((g) => g.last)]
      .filter((group) => group.items.length > 0)
      .map(({ name, items }) => ({ name, items: items.map((item) => ({ item, index: index++ })) }));
  });
  private readonly options = computed(() =>
    this.groups().flatMap((group) => group.items.map((entry) => entry.item))
  );
  protected readonly count = computed(() => this.options().length);
  protected readonly activeIndex = computed(() => {
    const index = this.options().findIndex((item) => item.key === this.activeKey());
    return index < 0 && this.count() > 0 ? 0 : index;
  });
  protected readonly activeId = computed(() =>
    this.activeIndex() < 0 ? null : `palette-option-${this.activeIndex()}`
  );
  protected readonly status = computed(() => {
    const { words } = this;
    if (this.count() === 0 && this.searching()) return words.searching;
    const count = this.count() > 0 ? words.count(this.count()) : words.noResults;
    return this.incomplete() ? `${count} ${words.incomplete}` : count;
  });

  constructor() {
    effect(() => {
      if (this.palette.view() !== 'palette') return;
      untracked(() => {
        this.source()?.opened?.();
        this.onInput(this.palette.text());
      });
    });
    // What was found belongs to the workspace it was found in, and so does an answer that is still to come.
    effect(() => {
      this.slug();
      untracked(() => {
        this.found.set(null);
        if (this.palette.view() === 'palette') this.onInput(this.text());
        else this.lookups.next('');
      });
    });
    effect(() => {
      const id = this.activeId();
      if (!id) return;
      afterNextRender(
        () =>
          this.results()
            ?.nativeElement.querySelector(`#${id}`)
            ?.scrollIntoView?.({ block: 'nearest' }),
        { injector: this.injector }
      );
    });
    this.lookups
      .pipe(
        switchMap((query) => (query.length < MIN_LOOKUP ? EMPTY : this.find(query))),
        takeUntilDestroyed()
      )
      .subscribe((found) => {
        this.found.set(found);
        this.searching.set(false);
      });
  }

  protected onInput(text: string): void {
    if (text === '?') return this.palette.showShortcuts();
    this.text.set(text);
    this.activeKey.set(null);
    this.searching.set(this.query().length >= MIN_LOOKUP && !!this.source()?.find);
    this.lookups.next(this.query());
  }

  protected onInputKey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    const count = this.count();
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        if (count > 0) {
          const step = event.key === 'ArrowDown' ? 1 : -1;
          this.activeKey.set(this.options()[(this.activeIndex() + step + count) % count].key);
        }
        break;
      case 'Enter':
        if (count > 0) this.choose(this.options()[this.activeIndex()]);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  protected choose(item: PaletteItem): void {
    this.palette.close();
    if (item.link) {
      const { link, queryParams } = item;
      void this.router.navigate(typeof link === 'string' ? [link] : [...link], { queryParams });
    }
    // Once the palette has given the focus back, so that a dialog can take it and return it to the same place.
    if (item.run) afterNextRender(item.run, { injector: this.injector });
  }

  protected onDocumentKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.isComposing || !this.auth.isAuthenticated()) return;
    const open = this.palette.view() === 'palette';
    if (isPaletteKey(event, this.apple)) {
      if (!open && this.dialogOpen()) return;
      event.preventDefault();
      if (open) this.palette.close();
      else this.palette.open();
    } else if (this.singleKeys.pressed(event) === '?') {
      event.preventDefault();
      this.palette.showShortcuts();
    }
  }

  private find(query: string): Observable<Found> {
    if (!this.source()?.find) return EMPTY;
    return timer(PAUSE_MS).pipe(
      switchMap(() => {
        const answers: Record<string, unknown> = {};
        let incomplete = false;
        const questions = Object.entries<ObservableInput<unknown>>(
          this.source()?.find?.(query) ?? {}
        ).map(([name, question]) =>
          from(question).pipe(
            take(1),
            tap((answer) => (answers[name] = answer)),
            catchError(() => {
              incomplete = true;
              return EMPTY;
            })
          )
        );
        return merge(...questions).pipe(
          last(null, null),
          map(() => ({ query, answers, incomplete }))
        );
      }),
      // The app couldn't even ask. The box goes on working.
      catchError(() => of({ query, answers: {}, incomplete: true }))
    );
  }

  /** The app's pages and its settings, the other workspaces, and the keyboard shortcuts. */
  private common(query: string): PaletteGroup[] {
    const { words } = this;
    const pages = rankBy(
      shownPages(this.config, this.nav()),
      (page) => `${page.label} ${page.keywords ?? ''}`,
      query
    ).map((page): PaletteItem => ({
      key: `page:${[page.link].flat().join('/')}`,
      label: page.label,
      link: page.link,
      queryParams: page.queryParams,
    }));
    const { settings: detail } = words;
    const settings = rankBy(
      query ? [...this.settings.person(), ...this.settings.workspace()] : [],
      ({ label, keywords }) => `${label} ${detail} ${keywords}`,
      query
    ).map(({ label, link }): PaletteItem => ({
      key: `page:${[link].flat().join('/')}`,
      label,
      detail,
      link,
    }));
    const others = this.workspaces.workspaces().filter((w) => w.slug !== this.slug());
    const workspaces = rankBy(query ? others : [], (w) => w.name, query).map((w): PaletteItem => ({
      key: `workspace:${w.slug}`,
      label: words.switchTo(w.name),
      detail: w.kind === 'Personal' ? words.personal : words.team,
      icon: SWITCH,
      link: ['/w', w.slug],
    }));
    const help = rankBy([words.shortcuts], (label) => label, query).map((label): PaletteItem => ({
      key: 'shortcuts',
      label,
      detail: this.singleKeys.on() ? '?' : null,
      icon: KEYBOARD,
      run: () => this.palette.showShortcuts(),
    }));
    return [
      { name: words.pages, items: [...pages, ...settings] },
      { name: words.workspaces, items: workspaces },
      { name: words.help, items: help },
    ];
  }

  private dialogOpen(): boolean {
    return !!this.document.querySelector('[aria-modal="true"]');
  }
}
