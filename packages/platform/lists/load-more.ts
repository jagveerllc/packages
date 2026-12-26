import {
  Component,
  ElementRef,
  Injector,
  type Signal,
  afterNextRender,
  inject,
  input,
} from '@angular/core';

/** What the button needs of a `PagedList`, whatever its items are. */
interface Pages {
  readonly cursor: Signal<string | null>;
  readonly loadingMore: Signal<boolean>;
  readonly moreError: Signal<string>;
  readonly version: number;
  more(): Promise<void>;
}

/**
 * The end of a `PagedList`: its "Load more" button, and in the same place the error of a page that
 * didn't load, with the button retrying exactly that page. Goes right after the items, or after the one
 * element that holds them (`[within]`). The button keeps the keyboard's focus while it loads. When the
 * last page removes it, focus moves to the first new item instead of the top of the page.
 */
@Component({
  selector: 'app-load-more',
  host: { class: 'block' },
  template: `
    @if (list().cursor()) {
      <div class="mt-4 flex flex-col items-center gap-2">
        @if (list().moreError(); as error) {
          <p class="text-sm text-danger-fg" role="alert">{{ error }}</p>
        }
        <button
          type="button"
          [class]="quiet() ? 'btn btn-ghost btn-sm' : 'btn btn-secondary'"
          [attr.aria-disabled]="list().loadingMore() ? 'true' : null"
          (click)="more()"
        >
          {{ list().loadingMore() ? words.loading : list().moreError() ? words.retry : label() }}
        </button>
      </div>
    }
  `,
})
export class LoadMore {
  readonly list = input.required<Pages>();
  readonly label = input($localize`Load more`);
  protected readonly words = { loading: $localize`Loading…`, retry: $localize`Try again` };
  /** A small text button, for a list inside a panel. */
  readonly quiet = input(false);
  /** The element holding the items, when they aren't siblings of this one. */
  readonly within = input<HTMLElement | null>(null);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  async more(): Promise<void> {
    const list = this.list();
    const version = list.version;
    const focused = this.host.contains(this.host.ownerDocument.activeElement);
    const within = this.within();
    const last = within ? within.lastElementChild : this.host.previousElementSibling;
    await list.more();
    if (!focused || list.version !== version || list.cursor() || list.moreError()) return;
    afterNextRender(
      () =>
        last?.nextElementSibling
          ?.querySelector<HTMLElement>('a[href], button:not([disabled]), summary, select')
          ?.focus(),
      { injector: this.injector }
    );
  }
}
