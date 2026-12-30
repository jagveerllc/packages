import { DestroyRef, inject, signal } from '@angular/core';
import { errorMessage } from '@jagveerllc/platform/http';
import { Announcer } from '@jagveerllc/platform/ui';

/** One page of a cursor-paged list, as every API returns it. */
export interface Page<T> {
  items: readonly T[];
  nextCursor?: string | null;
}

export interface PagedListOptions<T> {
  /** Reads one page: the first without a cursor, else the page that starts at it. */
  fetch: (cursor: string | undefined) => Promise<Page<T>>;
  /** What one item and several are called when more are announced, such as `['post', 'posts']`. */
  noun: readonly [one: string, many: string];
  /** What tells two items apart; their `id` when left out. */
  key?: (item: T) => string;
}

export interface LoadOptions {
  /** Keep the current items on screen until the new first page arrives (they are emptied otherwise). */
  keep?: boolean;
  /** Read up to this many pages in one go, to restore a list the reader had already opened further. */
  pages?: number;
}

/**
 * A list read page by page. {@link load} starts over from the first page, {@link more} adds the next one.
 * Both drop the answer when a newer `load` (or leaving the page) overtook them, and an item that is already
 * shown is never added twice. The two have their own error: a next page that fails leaves the list and its
 * position alone, and calling `more` again retries that same page.
 */
export class PagedList<T> {
  readonly items = signal<T[]>([]);
  readonly cursor = signal<string | null>(null);
  /** The first page is on its way. True until the first load ends, so an empty list isn't called empty yet. */
  readonly loading = signal(true);
  readonly error = signal('');
  readonly loadingMore = signal(false);
  readonly moreError = signal('');
  private readonly key: (item: T) => string;
  private revision = 0;
  private read = 0;

  constructor(
    private readonly options: PagedListOptions<T>,
    private readonly announcer: Announcer
  ) {
    this.key = options.key ?? ((item) => (item as { id: string }).id);
  }

  /** How many pages are shown. */
  get pages(): number {
    return this.read;
  }

  /** Changes with every {@link load} and {@link clear}: compare it to know whether a list is still the same one. */
  get version(): number {
    return this.revision;
  }

  /** The list from the top. Resolves to whether this load finished without an error or a newer load. */
  async load({ keep = false, pages = 1 }: LoadOptions = {}): Promise<boolean> {
    const revision = this.restart(!keep);
    this.loading.set(true);
    try {
      let page = await this.options.fetch(undefined);
      if (revision !== this.revision) return false;
      // Emptied when this load began: anything here now was published on this page meanwhile. It
      // stays on top until the server's page has it.
      const first = this.unique(page.items);
      this.items.update((items) => (keep ? first : [...this.unique(items, first), ...first]));
      this.read = 0;
      this.advance(page);
      while (this.read < pages && page.nextCursor) {
        page = await this.options.fetch(page.nextCursor);
        if (revision !== this.revision) return false;
        this.append(page);
      }
      return true;
    } catch (error) {
      if (revision === this.revision) this.error.set(errorMessage(error));
      return false;
    } finally {
      if (revision === this.revision) this.loading.set(false);
    }
  }

  /** The next page, after the items shown; the number added is announced. */
  async more(): Promise<void> {
    const cursor = this.cursor();
    const revision = this.revision;
    if (!cursor || this.loading() || this.loadingMore()) return;
    this.loadingMore.set(true);
    this.moreError.set('');
    try {
      const page = await this.options.fetch(cursor);
      if (revision !== this.revision) return;
      this.announce(this.append(page));
    } catch (error) {
      if (revision === this.revision) this.moreError.set(errorMessage(error));
    } finally {
      if (revision === this.revision) this.loadingMore.set(false);
    }
  }

  /** Empties the list without reading it again, and drops whatever is still on its way. */
  clear(): void {
    this.restart(true);
    this.loading.set(false);
  }

  /** Replaces the item with this key, or removes it (`null`). */
  replace(key: string, item: T | null): void {
    this.items.update((items) =>
      item
        ? items.map((i) => (this.key(i) === key ? item : i))
        : items.filter((i) => this.key(i) !== key)
    );
  }

  private restart(empty: boolean): number {
    this.error.set('');
    this.moreError.set('');
    this.loadingMore.set(false);
    if (empty) {
      this.read = 0;
      this.items.set([]);
      this.cursor.set(null);
    }
    return ++this.revision;
  }

  private append(page: Page<T>): number {
    const added = this.unique(page.items, this.items());
    this.items.update((items) => [...items, ...added]);
    this.advance(page);
    return added.length;
  }

  private advance(page: Page<T>): void {
    this.cursor.set(page.nextCursor ?? null);
    this.read++;
  }

  private unique(items: readonly T[], others: readonly T[] = []): T[] {
    const known = new Set(others.map(this.key));
    return items.filter((item) => {
      const key = this.key(item);
      if (known.has(key)) return false;
      known.add(key);
      return true;
    });
  }

  private announce(added: number): void {
    const [one, many] = this.options.noun;
    const text = added
      ? $localize`${added}:count: more ${added === 1 ? one : many}:things: loaded.`
      : $localize`No more ${many}:things:.`;
    this.announcer.announce(this.cursor() ? text : `${text} ${$localize`End of the list.`}`);
  }
}

/**
 * A {@link PagedList} for the page or component being created. Leaving it drops what is still loading. Read it with
 * `inlineErrors()`: the list shows its own failures.
 */
export function pagedList<T>(options: PagedListOptions<T>): PagedList<T> {
  const list = new PagedList(options, inject(Announcer));
  inject(DestroyRef).onDestroy(() => list.clear());
  return list;
}
