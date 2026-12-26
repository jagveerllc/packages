import {
  Component,
  DOCUMENT,
  DestroyRef,
  Injector,
  type OnInit,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  ConfirmService,
  CopyField,
  Dialog,
  LoadErrorComponent,
  initial,
} from '@jagveerllc/platform/ui';
import type { Observable } from 'rxjs';
import { PeoplePicker } from './people-picker';
import { ShareChoice } from './share-choice';
import type {
  ShareAdded,
  ShareCandidate,
  ShareEntry,
  ShareLinkChange,
  ShareOption,
  ShareSource,
  Sharing,
} from './sharing';
import { sharingWords } from './words';

const DAY_MS = 86_400_000;

type Picked = { id: string; undo: () => void };

/**
 * Who has access to one item, and changing it: people and groups with their levels, who can open the item at all, and
 * the link. The app says how in a `ShareSource`, and puts sections of its own, such as a public page, inside:
 *
 * `<app-share-dialog [source]="source" (closed)="sharing.set(false)"> … </app-share-dialog>`
 *
 * It asks before it takes access away, through the app's `<app-confirm-outlet />`.
 */
@Component({
  selector: 'app-share-dialog',
  imports: [CopyField, Dialog, LoadErrorComponent, PeoplePicker, ShareChoice],
  template: `
    <app-dialog
      [heading]="words.title(source().title)"
      [detail]="source().description"
      panelClass="max-w-xl"
      testId="share-dialog"
      (closed)="closed.emit()"
    >
      <div class="dialog-body space-y-6" [attr.aria-busy]="busy()">
        @if (failed()) {
          <app-load-error compact [message]="words.loadFailed" [busy]="busy()" (retry)="load()" />
        } @else if (sharing(); as state) {
          @if (!state.canManage) {
            <p class="notice notice-info">{{ words.readOnly }}</p>
          }

          @if (source().find) {
            <section aria-labelledby="share-people">
              <h3 id="share-people" class="section-title text-sm">{{ words.people }}</h3>
              @if (state.canManage) {
                <div class="mt-2 flex flex-col gap-2 sm:flex-row">
                  <app-people-picker class="min-w-0 flex-1" [find]="find" (picked)="add($event)" />
                  @if (levels().length > 1) {
                    <app-share-choice
                      class="sm:w-44"
                      [label]="words.newLevel"
                      [options]="levels()"
                      [value]="newLevel()"
                      (picked)="chosenLevel.set($event.id)"
                      data-testid="share-new-level"
                    />
                  }
                </div>
                @if (added(); as added) {
                  @if (added.link; as link) {
                    <div class="notice notice-info mt-3 block" data-testid="share-pass-on">
                      <p class="mb-2">{{ words.passOn(added.name) }}</p>
                      <app-copy-field [label]="words.passOnLink" [text]="link" testId="pass-on" />
                    </div>
                  } @else if (added.note; as note) {
                    <p class="hint">{{ note }}</p>
                  }
                }
              }
              <ul class="mt-3 divide-y divide-line">
                @for (entry of state.entries; track entry.id) {
                  <li
                    class="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5"
                    data-testid="share-entry"
                  >
                    <span class="avatar size-8" aria-hidden="true">{{ initial(entry.name) }}</span>
                    <!-- On a phone, the controls go below the name. -->
                    <div class="min-w-48 flex-1">
                      <p class="truncate text-sm text-fg">{{ entry.name }}</p>
                      @if (entry.detail; as detail) {
                        <p class="text-xs text-fg-3">{{ detail }}</p>
                      }
                    </div>
                    <div class="ml-auto flex items-center gap-2">
                      @if (levels().length > 1) {
                        @if (state.canManage && !entry.fixed && entry.levels?.length !== 1) {
                          <app-share-choice
                            class="w-44"
                            [label]="words.levelOf(entry.name)"
                            [options]="entry.levels ?? levels()"
                            [value]="entry.level"
                            (picked)="setLevel(entry, $event)"
                          />
                        } @else {
                          <span class="text-[13px] text-fg-2">{{ labelOf(entry.level) }}</span>
                        }
                      }
                      @if (state.canManage) {
                        <button
                          type="button"
                          class="btn btn-ghost btn-sm"
                          [attr.aria-label]="words.removeEntry(entry.name)"
                          (click)="remove(entry)"
                        >
                          {{ words.remove }}
                        </button>
                      }
                    </div>
                  </li>
                } @empty {
                  <li class="py-2.5 text-sm text-fg-3">{{ words.nobody }}</li>
                }
              </ul>
              @if (state.note; as note) {
                <p class="hint">{{ note }}</p>
              }
            </section>
          }

          @if (audience(); as audience) {
            <section aria-labelledby="share-audience">
              <h3 id="share-audience" class="section-title text-sm">{{ words.audience }}</h3>
              @if (state.canManage) {
                <app-share-choice
                  class="mt-2 block"
                  [label]="words.audience"
                  [options]="source().audiences!"
                  [value]="audience.id"
                  (picked)="setAudience($event)"
                  data-testid="share-audience"
                />
              } @else {
                <p class="mt-1 text-sm text-fg">{{ audience.label }}</p>
              }
              @if (audience.detail; as detail) {
                <p class="hint">{{ detail }}</p>
              }
            </section>
          }

          @if (state.link !== undefined) {
            <section aria-labelledby="share-link" data-testid="share-link">
              <h3 id="share-link" class="section-title text-sm">{{ words.link }}</h3>
              @if (state.link; as link) {
                <p class="mt-1 text-sm text-fg-2">{{ words.linkHelp }}</p>
                @if (address(); as url) {
                  <app-copy-field
                    class="mt-2 block"
                    [label]="words.linkAddress"
                    [text]="url"
                    testId="link"
                  />
                } @else if (state.canManage) {
                  <p class="hint">{{ words.linkLost }}</p>
                }
                <div class="mt-2 flex flex-wrap items-center gap-2 text-xs text-fg-3">
                  @if (state.canManage) {
                    @if (linkLevels().length > 1) {
                      <app-share-choice
                        class="w-44"
                        [label]="words.linkLevel"
                        [options]="linkLevels()"
                        [value]="link.level"
                        (picked)="setLinkLevel($event)"
                        data-testid="link-level"
                      />
                    }
                    <app-share-choice
                      [label]="words.linkEnds"
                      [options]="ends()"
                      [value]="end()"
                      (picked)="setEnd($event)"
                      data-testid="link-ends"
                    />
                    @if (end() === 'date') {
                      <input
                        #date
                        type="date"
                        class="input h-9 w-auto text-[13px]"
                        [attr.aria-label]="words.date"
                        [min]="tomorrow"
                        (keydown.enter)="setDate(date)"
                        data-testid="link-date"
                      />
                      <button
                        type="button"
                        class="btn btn-secondary btn-sm"
                        (click)="setDate(date)"
                      >
                        {{ words.setDate }}
                      </button>
                    }
                  } @else {
                    <span>{{ labelOf(link.level) }}</span>
                    <span>{{ endOf(link.expiresAt) }}</span>
                  }
                  @if (link.opened !== undefined) {
                    <span>{{ words.linkOpened(link.opened) }}</span>
                  }
                </div>
                @if (state.canManage) {
                  <div class="mt-3 flex flex-wrap gap-2">
                    <button type="button" class="btn btn-ghost btn-sm" (click)="renewLink()">
                      {{ words.renew }}
                    </button>
                    <button
                      type="button"
                      class="btn btn-danger-subtle btn-sm"
                      (click)="turnOffLink()"
                    >
                      {{ words.turnOff }}
                    </button>
                  </div>
                }
              } @else {
                <p class="mt-1 text-sm text-fg-2">{{ words.linkOff }}</p>
                @if (state.canManage) {
                  <button
                    type="button"
                    class="btn btn-secondary btn-sm mt-2"
                    (click)="turnOnLink()"
                  >
                    {{ words.linkOn }}
                  </button>
                }
              }
            </section>
          }
          <ng-content />
        } @else {
          <p class="py-8 text-center text-sm text-fg-3" role="status">{{ words.loading }}</p>
        }
        <p class="sr-only" role="status" data-testid="share-status">{{ said() }}</p>
      </div>

      <div class="dialog-footer">
        <button type="button" class="btn btn-primary" (click)="closed.emit()">
          {{ words.done }}
        </button>
      </div>
    </app-dialog>
  `,
})
export class ShareDialog implements OnInit {
  private readonly confirm = inject(ConfirmService);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly picker = viewChild(PeoplePicker);

  readonly source = input.required<ShareSource>();
  protected readonly words = sharingWords();
  readonly closed = output<void>();

  protected readonly initial = initial;
  protected readonly tomorrow = localDay(new Date(Date.now() + DAY_MS));
  protected readonly sharing = signal<Sharing | null>(null);
  protected readonly failed = signal(false);
  /** A change is running. The controls stay as they are, so that the focus does too, and another change waits. */
  protected readonly busy = signal(false);
  protected readonly said = signal('');
  /** Who was added last, when there is more to say about it. */
  protected readonly added = signal<(ShareAdded & { name: string }) | null>(null);

  protected readonly levels = computed(() => this.source().levels ?? []);
  protected readonly linkLevels = computed(() => this.source().linkLevels ?? this.levels());
  protected readonly chosenLevel = signal('');
  protected readonly newLevel = computed(() => this.chosenLevel() || weakest(this.levels()));
  protected readonly audience = computed(() =>
    this.source().audiences?.find((a) => a.id === this.sharing()?.audience)
  );
  protected readonly address = computed(() => {
    const url = this.sharing()?.link?.url;
    return url ? new URL(url, this.document.location.origin).href : null;
  });

  /** The person chose "on a date" and hasn't given it yet. */
  private readonly choosingDate = signal(false);
  protected readonly end = computed(() =>
    this.choosingDate() ? 'date' : (this.sharing()?.link?.expiresAt ?? 'never')
  );
  protected readonly ends = computed(() => {
    const { words } = this;
    const at = this.sharing()?.link?.expiresAt;
    return [
      ...(at ? [{ id: at, label: words.ends(at) }] : []),
      { id: 'never', label: words.never },
      ...[1, 7, 30].map((days) => ({ id: String(days), label: words.inDays(days) })),
      { id: 'date', label: words.onDate },
    ];
  });

  protected readonly find = (query: string) => this.source().find!(query);

  ngOnInit(): void {
    this.load();
  }

  /** Reads who has access again. */
  load(): void {
    this.busy.set(true);
    this.source()
      .load()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (sharing) => {
          this.sharing.set(sharing);
          this.failed.set(false);
          this.busy.set(false);
          this.keepFocus();
        },
        error: () => {
          this.failed.set(true);
          this.busy.set(false);
        },
      });
  }

  /**
   * Makes a change and reads who has access again. For a section of the app's own too:
   * `dialog.change(api.publish(id), () => 'Published.')`. `undo` puts the control back when the change fails.
   */
  change<T>(request: Observable<T>, done: (answer: T) => string, undo?: () => void): void {
    if (this.busy()) {
      undo?.();
      return;
    }
    this.busy.set(true);
    this.said.set('');
    this.added.set(null);
    let answer: T;
    // Not ended with the dialog: what the person asked for happens, also when they close it.
    request.subscribe({
      next: (value) => (answer = value),
      error: () => {
        this.busy.set(false);
        undo?.();
      },
      complete: () => {
        this.said.set(done(answer));
        this.choosingDate.set(false);
        if (!this.destroyRef.destroyed) this.load();
      },
    });
  }

  protected add(candidate: ShareCandidate): void {
    this.change(this.source().add!(candidate, this.newLevel()), (answer) => {
      const { note, link } = (answer ?? {}) as ShareAdded;
      this.picker()?.clear();
      this.added.set({ name: candidate.name, note, link });
      return note ?? this.words.shared(candidate.name);
    });
  }

  protected setLevel(entry: ShareEntry, level: Picked): void {
    this.change(
      this.source().setLevel!(entry, level.id),
      () => this.words.levelChanged(entry.name, this.labelOf(level.id)),
      level.undo
    );
  }

  protected async remove(entry: ShareEntry): Promise<void> {
    const { words } = this;
    const sure = await this.confirm.ask({
      title: words.removeTitle(entry.name),
      message: entry.removal ?? words.removeMessage,
      confirmLabel: words.remove,
    });
    if (sure) this.change(this.source().remove!(entry), () => words.removed(entry.name));
  }

  protected setAudience(audience: Picked): void {
    this.change(
      this.source().setAudience!(audience.id),
      () => this.words.audienceChanged(this.audienceLabel(audience.id)),
      audience.undo
    );
  }

  protected turnOnLink(): void {
    this.changeLink(
      { level: weakest(this.linkLevels()), expiresAt: null },
      this.words.linkTurnedOn
    );
  }

  protected setLinkLevel(level: Picked): void {
    this.changeLink({ level: level.id }, this.words.linkChanged, level.undo);
  }

  protected setEnd(end: Picked): void {
    this.choosingDate.set(end.id === 'date');
    if (end.id === 'date' || end.id === this.sharing()?.link?.expiresAt) return;
    const days = Number(end.id);
    const expiresAt = days ? new Date(Date.now() + days * DAY_MS).toISOString() : null;
    this.changeLink({ expiresAt }, this.words.linkChanged, end.undo);
  }

  protected setDate(field: HTMLInputElement): void {
    // Empty, half typed, or already over: the browser says which.
    if (!field.value || !field.reportValidity()) return field.focus();
    // The whole day counts, where the person is.
    const expiresAt = new Date(`${field.value}T23:59:59`).toISOString();
    this.changeLink({ expiresAt }, this.words.linkChanged);
  }

  protected async renewLink(): Promise<void> {
    const { words } = this;
    const sure = await this.confirm.ask({
      title: words.renewTitle,
      message: words.renewMessage,
      confirmLabel: words.renew,
    });
    if (sure) this.changeLink({ renew: true }, words.renewed);
  }

  protected async turnOffLink(): Promise<void> {
    const { words } = this;
    const sure = await this.confirm.ask({
      title: words.turnOffTitle,
      message: words.turnOffMessage,
      confirmLabel: words.turnOff,
    });
    if (sure) this.change(this.source().setLink!(null), () => words.turnedOff);
  }

  protected labelOf(level: string): string {
    return this.levels().find((l) => l.id === level)?.label ?? level;
  }

  protected endOf(expiresAt: string | null): string {
    return expiresAt ? this.words.ends(expiresAt) : this.words.never;
  }

  private audienceLabel(audience: string): string {
    return this.source().audiences?.find((a) => a.id === audience)?.label ?? audience;
  }

  private changeLink(change: Partial<ShareLinkChange>, done: string, undo?: () => void): void {
    const now = this.sharing()?.link;
    const link = { level: now?.level ?? '', expiresAt: now?.expiresAt ?? null, ...change };
    this.change(this.source().setLink!(link), () => done, undo);
  }

  /** The first field, once there is one, and again when what had the focus is gone. */
  private keepFocus(): void {
    afterNextRender(
      () => {
        const active = this.document.activeElement;
        if (active === this.document.body || active?.matches('[data-testid="close-dialog"]')) {
          this.picker()?.focus();
        }
      },
      { injector: this.injector }
    );
  }
}

const weakest = (levels: readonly ShareOption[]) => levels[0]?.id ?? '';

/** `yyyy-mm-dd` where the person is, for a date field. */
function localDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
