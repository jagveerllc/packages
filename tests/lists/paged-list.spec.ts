import { HttpErrorResponse } from '@angular/common/http';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LoadMore, type Page, type PagedList, pagedList } from '@jagveerllc/platform/lists';
import { Announcer } from '@jagveerllc/platform/ui';

const offline = new HttpErrorResponse({ status: 503, error: { type: 'x', detail: 'Offline.' } });
const settle = () => new Promise((resolve) => setTimeout(resolve));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

interface Item {
  id: string;
}
const page = (ids: string, nextCursor: string | null = null): Page<Item> => ({
  items: [...ids].map((id) => ({ id })),
  nextCursor,
});
const ids = (list: PagedList<Item>) =>
  list
    .items()
    .map((item) => item.id)
    .join('');

describe('pagedList', () => {
  const fetch = vi.fn<(cursor: string | undefined) => Promise<Page<Item>>>();
  const announce = vi.fn();
  const create = () =>
    TestBed.runInInjectionContext(() => pagedList<Item>({ fetch, noun: ['post', 'posts'] }));

  beforeEach(() => {
    fetch.mockReset();
    announce.mockReset();
    TestBed.configureTestingModule({
      providers: [{ provide: Announcer, useValue: { announce } }],
    });
  });

  it('adds the next page once each, and says how many came and when it ends', async () => {
    fetch.mockResolvedValueOnce(page('ab', 'c1'));
    const list = create();
    expect(list.loading()).toBe(true);
    expect(await list.load()).toBe(true);
    expect(list.loading()).toBe(false);

    fetch.mockResolvedValueOnce(page('bcd', 'c2'));
    await list.more();
    expect(fetch).toHaveBeenLastCalledWith('c1');
    expect(ids(list)).toBe('abcd');
    expect(announce).toHaveBeenLastCalledWith('2 more posts loaded.');

    fetch.mockResolvedValueOnce(page('e'));
    await list.more();
    expect(announce).toHaveBeenLastCalledWith('1 more post loaded. End of the list.');
    expect(list.pages).toBe(3);

    await list.more();
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('counts an item just once even when a page repeats its key', async () => {
    fetch.mockResolvedValueOnce(page('aab', 'c1')).mockResolvedValueOnce(page('bccd'));
    const list = create();
    await list.load();
    expect(ids(list)).toBe('ab');
    await list.more();
    expect(ids(list)).toBe('abcd');
    expect(announce).toHaveBeenLastCalledWith('2 more posts loaded. End of the list.');
  });

  it('keeps the open page count after a failed refresh so a retry restores the same depth', async () => {
    fetch.mockResolvedValueOnce(page('ab', 'c1')).mockResolvedValueOnce(page('cd', 'c2'));
    const list = create();
    await list.load({ pages: 2 });
    fetch.mockRejectedValueOnce(offline);
    expect(await list.load({ keep: true, pages: list.pages })).toBe(false);
    expect(ids(list)).toBe('abcd');
    expect(list.cursor()).toBe('c2');
    expect(list.pages).toBe(2);

    fetch.mockResolvedValueOnce(page('xa', 'new')).mockResolvedValueOnce(page('bc'));
    await list.load({ keep: true, pages: list.pages });
    expect(ids(list)).toBe('xabc');
    expect(list.pages).toBe(2);
  });

  it('keeps the list and the place when a next page fails, and retries that page', async () => {
    fetch.mockResolvedValueOnce(page('ab', 'c1'));
    const list = create();
    await list.load();
    fetch.mockRejectedValueOnce(offline);
    await list.more();
    expect(ids(list)).toBe('ab');
    expect(list.moreError()).toBe('Offline.');
    expect(list.error()).toBe('');

    fetch.mockResolvedValueOnce(page('c'));
    await list.more();
    expect(fetch).toHaveBeenLastCalledWith('c1');
    expect(ids(list)).toBe('abc');
    expect(list.moreError()).toBe('');
  });

  it('drops an answer that a newer load or leaving the page overtook', async () => {
    const slow = deferred<Page<Item>>();
    fetch.mockReturnValueOnce(slow.promise);
    const list = create();
    const first = list.load();
    await settle();
    fetch.mockResolvedValueOnce(page('new'));
    expect(await list.load()).toBe(true);
    slow.resolve(page('old', 'c1'));
    expect(await first).toBe(false);
    expect(ids(list)).toBe('new');
    expect(list.cursor()).toBeNull();

    const left = deferred<Page<Item>>();
    fetch.mockReturnValueOnce(left.promise);
    const leaving = list.load();
    await settle();
    TestBed.resetTestingModule();
    left.resolve(page('x'));
    expect(await leaving).toBe(false);
    expect(ids(list)).toBe('');
  });

  it('reads as many pages as were open, and keeps what was added while it loaded', async () => {
    fetch.mockImplementation((cursor) =>
      Promise.resolve(cursor ? page('cd', 'c2') : page('ab', 'c1'))
    );
    const list = create();
    const loading = list.load({ pages: 2 });
    list.items.update((items) => [{ id: 'mine' }, ...items]);
    await loading;
    expect(list.items().map((item) => item.id)).toEqual(['mine', 'a', 'b', 'c', 'd']);
    expect(list.cursor()).toBe('c2');
  });

  it('keeps the old items until the new first page is there when asked to', async () => {
    fetch.mockResolvedValueOnce(page('ab'));
    const list = create();
    await list.load();
    const next = deferred<Page<Item>>();
    fetch.mockReturnValueOnce(next.promise);
    const loading = list.load({ keep: true });
    expect(ids(list)).toBe('ab');
    next.resolve(page('c'));
    await loading;
    expect(ids(list)).toBe('c');
  });

  @Component({
    imports: [LoadMore],
    template: `
      <ul #rows>
        @for (item of list.items(); track item.id) {
          <li>
            <a [href]="'#' + item.id">{{ item.id }}</a>
          </li>
        }
      </ul>
      <app-load-more [list]="list" [within]="rows" />
    `,
  })
  class Host {
    readonly list = pagedList<Item>({ fetch, noun: ['post', 'posts'] });
  }

  it('offers the retry on the button, and moves focus to the first new item at the end', async () => {
    fetch.mockResolvedValueOnce(page('ab', 'c1'));
    const fixture = TestBed.createComponent(Host);
    const root = fixture.nativeElement as HTMLElement;
    document.body.append(root);
    await fixture.componentInstance.list.load();
    await fixture.whenStable();
    const button = () => root.querySelector('button');
    const press = async () => {
      button()!.focus();
      button()!.click();
      await settle();
      await fixture.whenStable();
    };

    fetch.mockRejectedValueOnce(offline);
    await press();
    expect(root.querySelector('[role=alert]')?.textContent).toBe('Offline.');
    expect(button()?.textContent?.trim()).toBe('Try again');
    expect(document.activeElement).toBe(button());

    fetch.mockResolvedValueOnce(page('cd'));
    await press();
    expect(button()).toBeNull();
    expect(document.activeElement?.textContent).toBe('c');
    root.remove();
  });
});
