import {
  Component,
  DOCUMENT,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  booleanAttribute,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { copyText } from './clipboard';

let nextId = 0;

/**
 * A labelled value to copy: one line in a read-only field, or (`block`) preformatted text. Without clipboard access
 * (an insecure origin, a denied permission) it selects the text to copy by hand. A live region says which happened.
 * A `secret` line is hidden until the person shows it.
 */
@Component({
  selector: 'app-copy-field',
  host: { class: 'block' },
  template: `
    <div class="flex items-center justify-between gap-2">
      <p class="label mb-0" [id]="labelId">{{ label() }}</p>
      @if (block()) {
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          (click)="copy()"
          [attr.aria-label]="copyLabel()"
          [attr.data-testid]="testId() + '-copy'"
        >
          {{ copied() ? words.copied : words.copy }}
        </button>
      }
    </div>
    @if (block()) {
      <pre
        #value
        class="mt-1 overflow-x-auto rounded-md border border-line bg-surface-2 p-3 font-mono text-xs break-all whitespace-pre-wrap text-fg"
        [attr.aria-labelledby]="labelId"
        [attr.data-testid]="testId() + '-text'"
        >{{ text() }}</pre>
    } @else {
      <div class="mt-1 flex gap-2">
        <input
          #value
          class="input min-w-0 flex-1 font-mono"
          readonly
          autocomplete="off"
          [type]="secret() && !shown() ? 'password' : 'text'"
          [attr.aria-labelledby]="labelId"
          [attr.aria-describedby]="hint() ? labelId + '-hint' : null"
          [value]="text()"
          (focus)="select()"
          [attr.data-testid]="testId() + '-value'"
        />
        @if (secret()) {
          <button
            type="button"
            class="btn btn-ghost shrink-0"
            (click)="shown.set(!shown())"
            [attr.aria-label]="shown() ? hideLabel() : showLabel()"
            [attr.data-testid]="testId() + '-show'"
          >
            {{ shown() ? words.hide : words.show }}
          </button>
        }
        <button
          type="button"
          class="btn btn-secondary shrink-0"
          (click)="copy()"
          [attr.aria-label]="copyLabel()"
          [attr.data-testid]="testId() + '-copy'"
        >
          {{ copied() ? words.copied : words.copy }}
        </button>
      </div>
    }
    @if (hint()) {
      <p class="hint" [id]="labelId + '-hint'">{{ hint() }}</p>
    }
    <p class="sr-only" role="status">{{ announcement() }}</p>
  `,
})
export class CopyField {
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly field = viewChild.required<ElementRef<HTMLElement>>('value');

  readonly label = input.required<string>();
  readonly text = input.required<string>();
  readonly testId = input('copy');
  readonly block = input(false, { transform: booleanAttribute });
  readonly secret = input(false, { transform: booleanAttribute });
  readonly hint = input<string>();

  protected readonly labelId = `copy-field-${++nextId}`;
  /** The buttons are named after what they copy, starting with the word they show. */
  protected readonly copyLabel = computed(() => $localize`Copy ${this.label()}:what:`);
  protected readonly showLabel = computed(() => $localize`Show ${this.label()}:what:`);
  protected readonly hideLabel = computed(() => $localize`Hide ${this.label()}:what:`);
  protected readonly words = {
    copy: $localize`Copy`,
    copied: $localize`Copied`,
    show: $localize`Show`,
    hide: $localize`Hide`,
  };
  protected readonly shown = signal(false);
  protected readonly copied = signal(false);
  protected readonly announcement = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  protected async copy(): Promise<void> {
    if (await copyText(this.text())) {
      this.copied.set(true);
      this.announcement.set($localize`${this.label()}:what: copied to the clipboard.`);
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.copied.set(false), 2000);
    } else {
      this.shown.set(true);
      // Once it is shown, so that the text itself is selected.
      afterNextRender(() => this.select(), { injector: this.injector });
      this.announcement.set($localize`The text is selected. Press Ctrl+C or Cmd+C to copy it.`);
    }
  }

  protected select(): void {
    const element = this.field().nativeElement;
    if (element instanceof HTMLInputElement) {
      element.focus();
      element.select();
      return;
    }
    this.document.defaultView?.getSelection()?.selectAllChildren(element);
  }
}
