import { DOCUMENT, Injectable, inject } from '@angular/core';
import { copyText } from './clipboard';
import { ToastService } from './toast.service';

export interface SharedLink {
  /** What is shared, for the share sheet. */
  title: string;
  /** A sentence that goes in front of the link. */
  text?: string;
  /** Absolute, or a path of this app. Default: the page that is open. */
  url?: string;
}

/**
 * Shares a page that anyone may open: the device's own share sheet where there is one, else it copies the link. The
 * answer is `copied` when the caller still has to say so: a sheet speaks for itself, and a link that can't be copied is
 * shown in a toast. `<app-share-button>` is the usual button for it. Call it in the click itself: browsers refuse later.
 */
@Injectable({ providedIn: 'root' })
export class LinkSharing {
  private readonly window = inject(DOCUMENT).defaultView!;
  private readonly toast = inject(ToastService);

  async share({ title, text, url }: SharedLink): Promise<'copied' | 'done'> {
    const { navigator, location } = this.window;
    const link = new URL(url ?? location.href, location.origin).href;
    const data = { title, ...(text ? { text } : {}), url: link };
    // Desktop browsers have share sheets too, but people there expect the link.
    const phone = this.window.matchMedia?.('(pointer: coarse)').matches;
    if (phone && navigator.canShare?.(data)) {
      try {
        await navigator.share(data);
        return 'done';
      } catch (error) {
        // Closing the sheet is an answer. Anything else falls back to the link.
        if (error instanceof DOMException && error.name === 'AbortError') return 'done';
      }
    }
    const copy = text ? `${text} ${link}` : link;
    if (await copyText(copy)) return 'copied';
    this.toast.info($localize`Copy this link: ${link}:link:`, 15_000);
    return 'done';
  }
}
