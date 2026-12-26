import { Injectable, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { type RouterStateSnapshot, TitleStrategy } from '@angular/router';
import { PLATFORM_CONFIG } from '@jagveerllc/platform/config';
import { Announcer } from '@jagveerllc/platform/ui';

/**
 * Names the page in the browser and to screen readers: the route's `title`, then the app ("Explore · Example").
 * A page that shows one thing names it with {@link set} once it knows its name.
 */
@Injectable({ providedIn: 'root' })
export class PageTitle extends TitleStrategy {
  private readonly title = inject(Title);
  private readonly announcer = inject(Announcer);
  private readonly app = inject(PLATFORM_CONFIG).app.name;
  private path: string | null = null;
  /** Whether the page that is open still may announce a name of its own. */
  private unnamed = false;

  override updateTitle(snapshot: RouterStateSnapshot): void {
    const path = snapshot.url.split(/[?#]/, 1)[0];
    // Neither a filter in the address nor a second call for the same page may undo the name it gave itself.
    if (path === this.path) return;
    // The browser reads the first page's title itself.
    const first = this.path === null;
    this.path = path;
    this.unnamed = true;
    this.write(this.buildTitle(snapshot) ?? '', !first);
  }

  /** The name of what the page shows, such as a document's. Empty: only the app's name. */
  set(page: string): void {
    // Announced once: a title that follows someone's typing would talk over them.
    this.write(page, this.unnamed);
    this.unnamed = false;
  }

  private write(page: string, announce: boolean): void {
    const title = page ? `${page} · ${this.app}` : this.app;
    if (announce && title !== this.title.getTitle()) this.announcer.announce(title);
    this.title.setTitle(title);
  }
}
