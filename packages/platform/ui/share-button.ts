import { Component, DestroyRef, inject, input, signal } from '@angular/core';
import { LinkSharing } from './link-sharing';

/**
 * The button that shares a page anyone may open (`LinkSharing`), and says when it copied the link.
 * `<app-share-button [title]="game.title" [url]="link" />`
 */
@Component({
  selector: 'app-share-button',
  host: { class: 'contents' },
  template: `
    <button type="button" [class]="buttonClass()" (click)="share()" data-testid="share">
      <svg
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        stroke-width="1.6"
        aria-hidden="true"
      >
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          d="M9 8.25H7.5a2.25 2.25 0 00-2.25 2.25v9a2.25 2.25 0 002.25 2.25h9a2.25 2.25 0 002.25-2.25v-9a2.25 2.25 0 00-2.25-2.25H15m0-3l-3-3m0 0l-3 3m3-3V15"
        />
      </svg>
      {{ copied() ? words.copied : label() }}
    </button>
    <span class="sr-only" role="status">{{ copied() ? words.said : '' }}</span>
  `,
})
export class ShareButton {
  private readonly sharing = inject(LinkSharing);
  /** What is shared, for the share sheet. */
  readonly title = input.required<string>();
  /** A sentence that goes in front of the link. */
  readonly text = input<string>();
  /** Absolute, or a path of this app. Default: the page that is open. */
  readonly url = input<string>();
  readonly label = input($localize`Share`);
  readonly buttonClass = input('btn btn-secondary');
  protected readonly copied = signal(false);
  protected readonly words = {
    copied: $localize`Link copied`,
    said: $localize`Link copied to the clipboard.`,
  };
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  protected async share(): Promise<void> {
    const link = { title: this.title(), text: this.text(), url: this.url() };
    if ((await this.sharing.share(link)) !== 'copied') return;
    this.copied.set(true);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.copied.set(false), 2000);
  }
}
