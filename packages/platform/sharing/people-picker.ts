import {
  Component,
  type ElementRef,
  computed,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { initial } from '@jagveerllc/platform/ui';
import { type Observable, Subject, catchError, map, of, switchMap, timer } from 'rxjs';
import type { ShareCandidate } from './sharing';
import { sharingWords } from './words';

/** The server is asked from this many characters on, when typing pauses. */
const MIN_QUERY = 3;
const PAUSE_MS = 300;

let nextId = 0;

/**
 * Finds someone by name or email: `<app-people-picker [find]="find" (picked)="add($event)" />`. A combobox: the list
 * opens under the field, the arrow keys go through it, Enter picks and Escape closes it. The text stays until the app
 * calls `clear()`, so that a refused person can be picked again.
 */
@Component({
  selector: 'app-people-picker',
  host: { class: 'relative block' },
  template: `
    <input
      #field
      type="text"
      class="input"
      role="combobox"
      aria-autocomplete="list"
      [attr.aria-label]="words.find"
      [attr.aria-expanded]="open()"
      [attr.aria-controls]="id + '-list'"
      [attr.aria-activedescendant]="open() && active() >= 0 ? id + '-' + active() : null"
      [attr.aria-describedby]="id + '-hint'"
      autocomplete="off"
      spellcheck="false"
      maxlength="254"
      [placeholder]="words.find"
      [value]="text()"
      (input)="type($any($event.target).value)"
      (keydown)="onKey($event)"
      (blur)="shut.set(true)"
      data-testid="people-search"
    />
    <p class="sr-only" [id]="id + '-hint'">{{ words.findHint }}</p>
    <ul
      class="menu top-full right-0 left-0 mt-1 max-h-64 overflow-y-auto"
      role="listbox"
      [id]="id + '-list'"
      [attr.aria-label]="words.candidates"
      [hidden]="!open() || found().length === 0"
    >
      @for (candidate of found(); track candidate.id) {
        <li
          role="option"
          class="menu-item cursor-pointer"
          [id]="id + '-' + $index"
          [class.menu-item-active]="$index === active()"
          [attr.aria-selected]="$index === active()"
          (mousedown)="$event.preventDefault()"
          (click)="pick(candidate)"
          data-testid="people-candidate"
        >
          <span class="avatar size-6 text-[11px]" aria-hidden="true">{{
            initial(candidate.name)
          }}</span>
          <span class="min-w-0 flex-1 truncate text-fg">{{ candidate.name }}</span>
          @if (candidate.detail; as detail) {
            <span class="shrink-0 text-xs text-fg-3">{{ detail }}</span>
          }
        </li>
      }
    </ul>
    <p
      role="status"
      [class]="
        open() && found().length === 0
          ? 'menu top-full right-0 left-0 mt-1 px-3 py-2 text-sm text-fg-3'
          : 'sr-only'
      "
      data-testid="people-status"
    >
      {{ status() }}
    </p>
  `,
})
export class PeoplePicker {
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  readonly find = input.required<(query: string) => Observable<readonly ShareCandidate[]>>();
  protected readonly words = sharingWords();
  readonly picked = output<ShareCandidate>();

  protected readonly id = `people-picker-${++nextId}`;
  protected readonly initial = initial;
  protected readonly text = signal('');
  protected readonly active = signal(-1);
  protected readonly shut = signal(true);
  /** Null while the person hasn't typed enough. */
  private readonly answer = signal<readonly ShareCandidate[] | 'searching' | 'failed' | null>(null);
  protected readonly found = computed(() => {
    const answer = this.answer();
    return Array.isArray(answer) ? (answer as readonly ShareCandidate[]) : [];
  });
  protected readonly open = computed(() => !this.shut() && this.answer() !== null);
  protected readonly status = computed(() => {
    if (!this.open()) return '';
    const answer = this.answer();
    if (answer === 'searching') return this.words.searching;
    if (answer === 'failed') return this.words.findFailed;
    return this.found().length
      ? this.words.foundCount(this.found().length)
      : this.words.nobodyFound;
  });
  private readonly query = new Subject<string>();

  constructor() {
    this.query
      .pipe(
        switchMap((query) =>
          query.length < MIN_QUERY
            ? of(null)
            : timer(PAUSE_MS).pipe(
                switchMap(() => this.find()(query)),
                catchError(() => of('failed' as const))
              )
        ),
        takeUntilDestroyed()
      )
      .subscribe((answer) => {
        this.answer.set(answer);
        this.active.set(Array.isArray(answer) && answer.length ? 0 : -1);
      });
  }

  focus(): void {
    this.field().nativeElement.focus();
  }

  clear(): void {
    this.type('');
  }

  protected type(text: string): void {
    this.text.set(text);
    this.shut.set(false);
    this.active.set(-1);
    const query = text.trim();
    this.answer.set(query.length < MIN_QUERY ? null : 'searching');
    this.query.next(query);
  }

  protected onKey(event: KeyboardEvent): void {
    const count = this.found().length;
    if (event.key === 'Escape' && this.open()) {
      // The list first; the dialog around it on the next Escape.
      event.preventDefault();
      this.shut.set(true);
    } else if (event.key === 'Enter' && this.open() && this.active() >= 0) {
      event.preventDefault();
      this.pick(this.found()[this.active()]);
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && count) {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      this.active.update((active) => (this.open() ? (active + step + count) % count : 0));
      this.shut.set(false);
    }
  }

  protected pick(candidate: ShareCandidate): void {
    this.shut.set(true);
    this.picked.emit(candidate);
  }
}
