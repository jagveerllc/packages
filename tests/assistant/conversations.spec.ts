import { TestBed } from '@angular/core/testing';
import { type AssistantConversation, Conversations } from '@jagveerllc/platform/assistant';
import { type Page, pagedList } from '@jagveerllc/platform/lists';
import { provideTestApp } from '@jagveerllc/platform/testing';

const saved = (id: string, title: string): AssistantConversation => ({
  id,
  title,
  updatedAt: '2026-12-22T09:30:00Z',
});

async function show(
  fetch: (cursor?: string) => Promise<Page<AssistantConversation>>,
  inputs: Record<string, unknown> = {}
) {
  TestBed.configureTestingModule({ providers: [provideTestApp()] });
  const list = TestBed.runInInjectionContext(() =>
    pagedList<AssistantConversation>({ fetch, noun: ['conversation', 'conversations'] })
  );
  const fixture = TestBed.createComponent(Conversations<AssistantConversation>);
  fixture.componentRef.setInput('list', list);
  for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
  const events: string[] = [];
  fixture.componentInstance.started.subscribe(() => events.push('started'));
  fixture.componentInstance.opened.subscribe((id) => events.push(`opened ${id}`));
  fixture.componentInstance.removed.subscribe((id) => events.push(`removed ${id}`));
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const all = (id: string) => [...root.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
  return {
    list,
    root,
    events,
    all,
    click: async (id: string, index = 0) => {
      all(id)[index].click();
      await fixture.whenStable();
    },
  };
}

describe('Conversations', () => {
  it('lists the saved ones, marks the open one and says which one the person chose', async () => {
    const { root, all, click, events } = await show(
      async (cursor) =>
        cursor
          ? { items: [saved('c', 'And in May?')] }
          : {
              items: [saved('a', 'When do we ship?'), saved('b', 'Who decides?')],
              nextCursor: '2',
            },
      { active: 'b' }
    );
    expect(all('conversation').map((item) => item.getAttribute('aria-current'))).toEqual([
      null,
      'true',
    ]);
    expect(all('conversation-delete')).toHaveLength(0);
    await click('conversation');
    await click('conversation-new');
    expect(events).toEqual(['opened a', 'started']);

    [...root.querySelectorAll('button')].at(-1)!.click();
    await vi.waitFor(() => expect(all('conversation')).toHaveLength(3));
  });

  it('deletes one after asking, and says why when that fails', async () => {
    const remove = vi
      .fn()
      .mockRejectedValueOnce(new Error('Try again later.'))
      .mockResolvedValue(null);
    const { root, all, click, events } = await show(
      async () => ({ items: [saved('a', 'When do we ship?'), saved('b', 'Who decides?')] }),
      { remove }
    );
    expect(all('conversation-delete')[1].textContent).toContain('Delete “Who decides?”');
    await click('conversation-delete', 1);
    expect(root.querySelector('[role=alertdialog]')!.textContent).toContain('“Who decides?”');
    expect(remove).not.toHaveBeenCalled();

    await click('confirm');
    expect(root.querySelector('[role=alertdialog] [role=alert]')).not.toBeNull();
    expect(all('conversation')).toHaveLength(2);
    expect(events).toEqual([]);

    await click('confirm');
    expect(remove).toHaveBeenCalledWith('b');
    expect(root.querySelector('[role=alertdialog]')).toBeNull();
    expect(all('conversation')).toHaveLength(1);
    expect(events).toEqual(['removed b']);
    expect(document.activeElement).toBe(all('conversation-new')[0]);
  });

  it('says that nothing is saved yet, and never when the list didn’t load', async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error('No connection.'))
      .mockResolvedValue({ items: [] });
    const { root, list } = await show(fetch);
    expect(root.querySelector('[role=alert]')).not.toBeNull();
    expect(root.textContent).not.toContain('are saved here');
    root.querySelector<HTMLElement>('[role=alert] button')!.click();
    await vi.waitFor(() => expect(list.loading()).toBe(false));
    TestBed.tick();
    expect(root.querySelector('[role=alert]')).toBeNull();
    expect(root.textContent).toContain('are saved here');
  });
});
