import {
  Component,
  type ElementRef,
  Injector,
  type OnInit,
  afterNextRender,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { errorMessage } from '@jagveerllc/platform/http';
import { RegionDatePipe } from '@jagveerllc/platform/i18n';
import { LoadMore, type PagedList } from '@jagveerllc/platform/lists';
import { Announcer, ConfirmDialogComponent, LoadErrorComponent } from '@jagveerllc/platform/ui';
import { conversationWords } from './words';

/** A saved conversation, as a list shows it. */
export interface AssistantConversation {
  readonly id: string;
  /** Its first question, or the start of it. */
  readonly title: string;
  readonly updatedAt: string;
}

/**
 * The person's saved conversations, the one used last first, beside `<app-assistant>` or in its place on a small screen.
 * It loads the list when it appears. The app loads it again after an answer, with `list.load({ keep: true })`.
 *
 * `<app-conversations [list]="chat.saved" [active]="chat.id()" [remove]="chat.remove" (started)="chat.restart()"
 * (opened)="chat.open($event)" />`
 */
@Component({
  selector: 'app-conversations',
  imports: [ConfirmDialogComponent, LoadErrorComponent, LoadMore, RegionDatePipe],
  host: { class: 'block' },
  template: `
    <button
      #start
      type="button"
      class="btn btn-secondary btn-sm w-full"
      (click)="started.emit()"
      data-testid="conversation-new"
    >
      {{ words.start }}
    </button>
    <h2 class="eyebrow mt-5">{{ words.title }}</h2>
    @if (list().error(); as error) {
      <app-load-error
        class="mt-2"
        compact
        [message]="error"
        [busy]="list().loading()"
        (retry)="list().load()"
      />
    } @else if (list().loading() && !list().items().length) {
      <p class="mt-2 text-sm text-fg-3" role="status">{{ words.loading }}</p>
    } @else if (!list().items().length) {
      <p class="mt-2 text-sm text-fg-3">{{ words.empty }}</p>
    }
    <ul #rows class="mt-2 space-y-0.5">
      @for (item of list().items(); track item.id) {
        <li class="flex items-center gap-1">
          <button
            type="button"
            class="menu-item min-w-0 flex-1 flex-col items-start gap-0 py-1.5 aria-[current]:bg-surface-2 forced-colors:aria-[current]:outline"
            [attr.aria-current]="item.id === active() ? 'true' : null"
            (click)="opened.emit(item.id)"
            data-testid="conversation"
          >
            <span class="w-full truncate">{{ item.title }}</span>
            <span class="text-xs text-fg-3">{{ item.updatedAt | regionDate: 'monthDayTime' }}</span>
          </button>
          @if (remove()) {
            <button
              type="button"
              class="btn btn-ghost btn-icon btn-sm"
              (click)="failed.set(null); removing.set(item)"
              data-testid="conversation-delete"
            >
              <svg
                class="size-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                stroke-width="1.6"
                aria-hidden="true"
              >
                <path stroke-linecap="round" stroke-linejoin="round" [attr.d]="bin" />
              </svg>
              <span class="sr-only">{{ words.remove(item.title) }}</span>
            </button>
          }
        </li>
      }
    </ul>
    <app-load-more [list]="list()" [within]="rows" [label]="words.older" [quiet]="true" />
    @if (removing(); as item) {
      <app-confirm-dialog
        [title]="words.removeTitle"
        [message]="words.removeText(item.title)"
        [confirmLabel]="words.removeConfirm"
        [busy]="busy()"
        [error]="failed()"
        (confirmed)="confirmed(item)"
        (cancelled)="removing.set(null)"
      />
    }
  `,
})
export class Conversations<T extends AssistantConversation> implements OnInit {
  readonly list = input.required<PagedList<T>>();
  /** The one that is open. */
  readonly active = input<string | null>(null);
  /** Deletes one on the server, with `inlineErrors()`. Without it, nothing can be deleted. */
  readonly remove = input<(id: string) => Promise<unknown>>();
  /** The person wants a new one. */
  readonly started = output<void>();
  readonly opened = output<string>();
  /** One is gone. When it was open, start a new one. */
  readonly removed = output<string>();

  private readonly announcer = inject(Announcer);
  private readonly injector = inject(Injector);
  private readonly start = viewChild.required<ElementRef<HTMLElement>>('start');
  protected readonly words = conversationWords();
  protected readonly removing = signal<T | null>(null);
  protected readonly busy = signal(false);
  protected readonly failed = signal<string | null>(null);
  protected readonly bin =
    'M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0';

  ngOnInit(): void {
    void this.list().load({ keep: true });
  }

  protected async confirmed({ id }: T): Promise<void> {
    this.busy.set(true);
    this.failed.set(null);
    try {
      await this.remove()!(id);
      this.list().replace(id, null);
      this.removing.set(null);
      this.announcer.announce(this.words.removed);
      // The button that opened the question is gone with its row.
      afterNextRender(() => this.start().nativeElement.focus(), { injector: this.injector });
      this.removed.emit(id);
    } catch (error) {
      this.failed.set(errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
