import { HttpClient } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  type ElementRef,
  InjectionToken,
  type OnInit,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { errorMessage, inlineErrors } from '@jagveerllc/platform/http';
import { RelativeTimePipe } from '@jagveerllc/platform/i18n';
import {
  ConfirmService,
  CopyField,
  LoadErrorComponent,
  ToastService,
} from '@jagveerllc/platform/ui';
import { type Observable, finalize } from 'rxjs';
import { channelWords } from './words';

/** Something that can be posted. `id` is the event's name on the server. */
export interface ChannelEvent {
  readonly id: string;
  readonly label: string;
  /** What it means, below the label. */
  readonly hint?: string;
  /** A new channel starts without it: the person has to choose it. */
  readonly off?: boolean;
}

/** Slack, Teams, or somebody's own server, which gets signed calls. */
export type ChannelFormat = 'slack' | 'teams' | 'signed';

/** What `MapChannel` answers. */
interface Channel {
  readonly format: ChannelFormat;
  readonly addressHint: string;
  readonly events: readonly string[];
  readonly enabled: boolean;
  readonly secret: string | null;
  readonly lastPostedAt: string | null;
  readonly lastFailedAt: string | null;
  readonly lastError: string | null;
}

const EXAMPLES: Record<ChannelFormat, string> = {
  slack: 'https://hooks.slack.com/services/…',
  teams: 'https://…/workflows/…',
  signed: 'https://',
};

// Counters belong to the app injector so separate prerenders start from the same IDs.
const NEXT_ID = new InjectionToken<() => number>('NEXT_CHANNEL_CARD_ID', {
  providedIn: 'root',
  factory: () => {
    let next = 0;
    return () => ++next;
  },
});

/**
 * Where a workspace, a project or an agent posts what happens: a chat in Slack or Teams, or somebody's own server. It
 * goes on a settings page, for people who may decide this, and talks to the server's `MapChannel(path)` itself.
 *
 * `<app-channel-card heading="Post to a channel" path="/api/workspaces/studio/channel" [events]="events">What it is
 * for, in a sentence.</app-channel-card>`
 *
 * It asks through the app's `<app-confirm-outlet />` before it disconnects.
 */
@Component({
  selector: 'app-channel-card',
  imports: [CopyField, LoadErrorComponent, RelativeTimePipe],
  host: { class: 'block' },
  template: `
    <section class="card" [attr.aria-labelledby]="id + '-title'" data-testid="channel-card">
      <h2 class="section-title" [id]="id + '-title'">{{ heading() }}</h2>
      <p class="mt-1 text-sm text-fg-2"><ng-content /></p>

      @if (error(); as text) {
        <app-load-error
          compact
          class="mt-5"
          [message]="words.loadFailed"
          [detail]="text"
          (retry)="load()"
        />
      } @else if (loading()) {
        <div class="mt-5 space-y-2" aria-busy="true">
          <div class="skeleton h-4 w-48"></div>
          <div class="skeleton h-9 w-full"></div>
        </div>
      } @else {
        <form
          class="mt-5 space-y-5"
          novalidate
          (submit)="$event.preventDefault(); save()"
          data-testid="channel-form"
        >
          @if (formats().length > 1) {
            <div>
              <label class="label" [for]="id + '-format'">{{ words.format }}</label>
              <select
                class="select sm:max-w-xs"
                [id]="id + '-format'"
                (change)="format.set($any($event.target).value)"
                data-testid="channel-format"
              >
                @for (option of formats(); track option) {
                  <option [value]="option" [selected]="option === format()">
                    {{ words[option] }}
                  </option>
                }
              </select>
            </div>
          }

          <div>
            <label class="label" [for]="id + '-address'">{{ words.address }}</label>
            <input
              #address
              class="input font-mono"
              type="url"
              autocomplete="off"
              spellcheck="false"
              [id]="id + '-address'"
              [placeholder]="kept() ? '' : examples[format()]"
              [attr.aria-describedby]="id + '-help' + (refused() ? ' ' + id + '-refused' : '')"
              [attr.aria-invalid]="refused() ? 'true' : null"
              (input)="typed()"
              data-testid="channel-address"
            />
            @if (refused(); as text) {
              <p
                class="field-error break-words"
                role="alert"
                [id]="id + '-refused'"
                data-testid="channel-refused"
              >
                {{ text }}
              </p>
            }
            <p class="hint break-words" [id]="id + '-help'">
              {{ kept() ? words.saved(channel()!.addressHint) : help() }}
            </p>
          </div>

          @if (events().length > 1 || events()[0]?.off) {
            <fieldset>
              <legend class="label">{{ words.events }}</legend>
              <div class="grid gap-2 sm:grid-cols-2">
                @for (event of events(); track event.id; let i = $index) {
                  <label class="flex items-start gap-2.5 text-sm">
                    <input
                      class="checkbox mt-0.5"
                      type="checkbox"
                      [checked]="chosen().includes(event.id)"
                      [attr.aria-describedby]="event.hint ? id + '-event-' + i : null"
                      (change)="choose(event.id, $any($event.target).checked)"
                      [attr.data-testid]="'channel-event-' + event.id"
                    />
                    <span>
                      {{ event.label }}
                      @if (event.hint; as hint) {
                        <span class="block text-xs text-fg-3" [id]="id + '-event-' + i">{{
                          hint
                        }}</span>
                      }
                    </span>
                  </label>
                }
              </div>
            </fieldset>
          }

          @if (channel()) {
            <label class="flex items-center gap-2.5 text-sm font-medium">
              <input
                class="checkbox"
                type="checkbox"
                [checked]="enabled()"
                (change)="enabled.set($any($event.target).checked)"
                data-testid="channel-enabled"
              />
              {{ words.enabled }}
            </label>
          }

          <div class="flex flex-wrap items-center gap-2">
            <!-- Not disabled while it works: that would drop the focus to the top of the page. -->
            <button
              type="submit"
              class="btn btn-primary"
              [attr.aria-disabled]="busy() ? 'true' : null"
              data-testid="channel-save"
            >
              {{ channel() ? words.save : words.connect }}
            </button>
            @if (channel()) {
              <button
                type="button"
                class="btn btn-secondary"
                [attr.aria-disabled]="busy() ? 'true' : null"
                (click)="test()"
                data-testid="channel-test"
              >
                {{ words.test }}
              </button>
              <button
                type="button"
                class="btn btn-danger-subtle"
                [attr.aria-disabled]="busy() ? 'true' : null"
                (click)="remove()"
                data-testid="channel-remove"
              >
                {{ words.remove }}
              </button>
            }
            @if (busy()) {
              <span class="spinner spinner-sm" aria-hidden="true"></span>
            }
          </div>
        </form>

        @if (channel(); as channel) {
          <div class="mt-6 space-y-4 border-t border-line pt-5">
            @if (channel.lastError; as text) {
              <p class="notice notice-danger" role="alert" data-testid="channel-last-error">
                <span class="min-w-0 break-words">
                  {{ words.failed }} ({{ channel.lastFailedAt | relativeTime }}): {{ text }}
                </span>
              </p>
            }
            <p class="text-sm text-fg-2" data-testid="channel-last-posted">
              @if (channel.lastPostedAt; as at) {
                {{ words.lastPosted }}: {{ at | relativeTime }}
              } @else {
                {{ words.neverPosted }}
              }
            </p>
            @if (channel.format === 'signed') {
              @if (channel.secret; as secret) {
                <app-copy-field
                  secret
                  testId="channel-secret"
                  [label]="words.secret"
                  [text]="secret"
                  [hint]="words.secretHint"
                />
              } @else {
                <p class="notice notice-warning">{{ words.secretLost }}</p>
              }
              <button
                type="button"
                class="btn btn-secondary btn-sm"
                [attr.aria-disabled]="busy() ? 'true' : null"
                (click)="renew()"
                data-testid="channel-renew"
              >
                {{ words.renew }}
              </button>
            }
          </div>
        }
      }
    </section>
  `,
})
export class ChannelCard implements OnInit {
  /** The address of the server's `MapChannel` for this owner. Build the card anew for another one. */
  readonly path = input.required<string>();
  readonly heading = input.required<string>();
  /** What can be posted. With only one, the card doesn't ask, unless that one is `off`. */
  readonly events = input.required<readonly ChannelEvent[]>();
  /** Where it can post. With only one, the card doesn't ask. */
  readonly formats = input<readonly ChannelFormat[]>(['slack', 'teams', 'signed']);

  protected readonly id = `channel-${inject(NEXT_ID)()}`;
  protected readonly words = channelWords();
  protected readonly examples = EXAMPLES;
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly busy = signal(false);
  protected readonly channel = signal<Channel | null>(null);
  protected readonly format = signal<ChannelFormat>('slack');
  protected readonly chosen = signal<readonly string[]>([]);
  protected readonly enabled = signal(true);
  /** Why the server didn't take what the person entered. */
  protected readonly refused = signal('');
  /** Saving without an address goes on with the one there is. */
  protected readonly kept = computed(() => this.channel()?.format === this.format());
  protected readonly help = computed(() => this.words[`${this.format()}Help` as const]);

  private readonly http = inject(HttpClient);
  private readonly toasts = inject(ToastService);
  private readonly confirm = inject(ConfirmService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly address = viewChild<ElementRef<HTMLInputElement>>('address');

  ngOnInit(): void {
    this.load();
  }

  protected load(): void {
    this.error.set('');
    this.loading.set(true);
    this.http
      .get<Channel | null>(this.path(), inlineErrors())
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (channel) => this.show(channel),
        error: (error: unknown) => this.error.set(errorMessage(error)),
      });
  }

  protected choose(id: string, on: boolean): void {
    this.chosen.update((chosen) => (on ? [...chosen, id] : chosen.filter((other) => other !== id)));
  }

  protected typed(): void {
    this.refused.set('');
    // A channel whose address was gone is off. Whoever enters a new one wants posts there.
    if (this.channel()?.enabled === false) this.enabled.set(true);
  }

  protected save(): void {
    const isNew = !this.channel();
    const body = {
      format: this.format(),
      address: this.address()?.nativeElement.value.trim() || null,
      events: this.chosen(),
      enabled: this.enabled(),
    };
    this.refused.set('');
    this.run(this.http.put<Channel>(this.path(), body, inlineErrors()), {
      next: (channel) => {
        this.show(channel);
        this.address()!.nativeElement.value = '';
        this.toasts.success(isNew ? this.words.connected : this.words.changed);
      },
      error: (error) => {
        this.refused.set(errorMessage(error));
        this.address()?.nativeElement.focus();
      },
    });
  }

  protected test(): void {
    this.run(this.http.post<Channel>(`${this.path()}/test`, null), {
      // What failed is on the card. A channel whose address is gone was turned off by the test.
      next: (channel) => {
        if (this.channel()?.enabled && !channel.enabled) this.enabled.set(false);
        this.channel.set(channel);
        if (!channel.lastError) this.toasts.success(this.words.testWorked);
      },
    });
  }

  protected async renew(): Promise<void> {
    if (this.busy()) return;
    const { renewTitle: title, renewMessage: message, renew: confirmLabel } = this.words;
    if (!(await this.confirm.ask({ title, message, confirmLabel }))) return;
    this.run(this.http.post<Channel>(`${this.path()}/secret`, null), {
      next: (channel) => {
        this.channel.set(channel);
        this.toasts.success(this.words.renewed);
      },
    });
  }

  protected async remove(): Promise<void> {
    if (this.busy()) return;
    const { removeTitle: title, removeMessage: message, remove: confirmLabel } = this.words;
    if (!(await this.confirm.ask({ title, message, confirmLabel }))) return;
    this.run(this.http.delete<null>(this.path()), {
      next: () => {
        this.show(null);
        this.toasts.success(this.words.removed);
      },
    });
  }

  private show(channel: Channel | null): void {
    this.channel.set(channel);
    this.format.set(channel?.format ?? this.formats()[0]);
    this.enabled.set(channel?.enabled ?? true);
    const first = this.events().filter((event) => !event.off);
    this.chosen.set(channel?.events ?? first.map((event) => event.id));
  }

  private run<T>(
    request: Observable<T>,
    then: { next: (answer: T) => void; error?: (error: unknown) => void }
  ): void {
    if (this.busy()) return;
    this.busy.set(true);
    request
      .pipe(
        finalize(() => this.busy.set(false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({ next: then.next, error: then.error ?? (() => undefined) });
  }
}
