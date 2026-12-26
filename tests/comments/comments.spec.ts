import { Component, signal, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@jagveerllc/platform/auth';
import { CommentBox, CommentRow, type CommentView } from '@jagveerllc/platform/comments';
import { StubAuthProvider, provideTestApp } from '@jagveerllc/platform/testing';
import { ConfirmService } from '@jagveerllc/platform/ui';

const THEIRS: CommentView = {
  id: 'c1',
  author: { id: 'ws_ada', kind: 'person', handle: 'ada', name: 'Ada Lovelace', picture: null },
  text: '<b>Look</b>\n  at step 12',
  createdAt: '2026-12-01T12:00:00Z',
  mine: false,
  canDelete: false,
  hidden: false,
};

@Component({
  imports: [CommentBox, CommentRow],
  template: `
    <app-comment-box
      [(text)]="text"
      audience="Everyone with the link sees it."
      [busy]="busy()"
      [error]="error()"
      [disabled]="disabled()"
      (send)="sent.push($event)"
      ><i>At step 12</i><b commentAbove>Replying</b></app-comment-box
    >
    <app-comment-row [comment]="comment()" [busy]="busy()" (remove)="removed()"
      ><button type="button">Reply</button><em commentLead>&#64;max </em></app-comment-row
    >
  `,
})
class Page {
  readonly box = viewChild.required(CommentBox);
  readonly text = signal('');
  readonly busy = signal(false);
  readonly error = signal('');
  readonly disabled = signal(false);
  readonly comment = signal(THEIRS);
  readonly sent: string[] = [];
  readonly removed = vi.fn();
}

async function open(signedIn = true) {
  const auth = new StubAuthProvider();
  TestBed.configureTestingModule({
    providers: [provideTestApp({ auth: signedIn ? auth.signIn() : auth })],
  });
  const fixture = TestBed.createComponent(Page);
  // A form that isn't in the document doesn't submit.
  document.body.append(fixture.nativeElement);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const button = (name: string) =>
    [...el.querySelectorAll('button')].find((b) => b.textContent.trim() === name);
  return {
    el,
    page: fixture.componentInstance,
    row: el.querySelector('article')!,
    button,
    area: () => el.querySelector('textarea')!,
    write: async (words: string) => {
      const area = el.querySelector('textarea')!;
      area.value = words;
      area.dispatchEvent(new Event('input'));
      await fixture.whenStable();
    },
    press: async (name: string) => {
      button(name)!.click();
      await fixture.whenStable();
    },
    settle: () => fixture.whenStable(),
  };
}

describe('CommentBox', () => {
  it('sends the comment without the spaces around it, and keeps it until the app empties it', async () => {
    const { page, area, el, press, settle, write } = await open();
    expect(document.getElementById(area().getAttribute('aria-describedby')!)?.textContent).toBe(
      'Everyone with the link sees it.'
    );
    expect(el.querySelector('form')!.textContent).toMatch(/Replying.*At step 12/s);
    await write('  Hello\nthere ');
    expect(page.text()).toBe('  Hello\nthere ');
    expect(el.textContent).toContain('14 / 1,000');
    await press('Post comment');
    expect(page.sent).toEqual(['Hello\nthere']);
    expect(area().value).toBe('  Hello\nthere ');
    area().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }));
    expect(page.sent).toHaveLength(2);
    page.text.set('');
    await settle();
    expect(area().value).toBe('');
  });

  it('sends nothing twice, empty or while nothing can be posted', async () => {
    const { page, area, press, settle, write } = await open();
    await write('  ');
    await press('Post comment');
    expect(document.activeElement).toBe(area());
    await write('Hello');
    page.busy.set(true);
    await settle();
    expect(area().readOnly).toBe(true);
    await press('Post comment');
    page.busy.set(false);
    page.disabled.set(true);
    await settle();
    await press('Post comment');
    expect(page.sent).toEqual([]);
  });

  it('says why it failed, and puts the cursor in the box', async () => {
    const { page, area, el, settle } = await open();
    page.error.set('Wait a moment.');
    await settle();
    expect(el.querySelector('[role=alert]')?.textContent).toBe('Wait a moment.');
    page.box().focus();
    expect(document.activeElement).toBe(area());
  });

  it('asks a visitor to sign in', async () => {
    const { page, el, press } = await open(false);
    const login = vi.spyOn(TestBed.inject(AuthService), 'login').mockResolvedValue();
    expect(el.querySelector('textarea')).toBeNull();
    await press('Sign in to comment');
    expect(login).toHaveBeenCalled();
    page.box().focus();
  });
});

describe('CommentRow', () => {
  it('shows the text as it was written, and lets others report it', async () => {
    const { row, button, press, el } = await open();
    expect(row.querySelector('p')!.textContent).toBe('@max <b>Look</b>\n  at step 12');
    expect(row.querySelector('a')!.getAttribute('href')).toBe('/u/ada');
    expect(row.querySelector('time')!.getAttribute('datetime')).toBe(THEIRS.createdAt);
    expect(button('Reply')).toBeTruthy();
    expect(button('Delete')).toBeUndefined();
    await press('Report');
    expect(el.querySelector('[role=dialog]')?.textContent).toContain('Report this comment');
  });

  it('asks before it deletes', async () => {
    const { page, button, press, row, settle } = await open();
    const ask = vi.spyOn(TestBed.inject(ConfirmService), 'ask').mockResolvedValue(false);
    page.comment.set({ ...THEIRS, mine: true, canDelete: true });
    await settle();
    expect(row.textContent).toContain('You');
    expect(button('Report')).toBeUndefined();
    await press('Delete');
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ title: 'Delete this comment?' }));
    expect(page.removed).not.toHaveBeenCalled();
    ask.mockResolvedValue(true);
    await press('Delete');
    expect(page.removed).toHaveBeenCalledTimes(1);
    page.busy.set(true);
    await settle();
    await press('Delete');
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('tells the author that a moderator hid it, and leaves out a text that isn’t shown', async () => {
    const { page, row, settle } = await open();
    page.comment.set({ ...THEIRS, author: null, text: null, mine: true, hidden: true });
    await settle();
    expect(row.textContent).toContain('Nobody else sees this comment.');
    expect(row.textContent).not.toContain('Look');
    expect(row.querySelector('app-profile-name')).toBeNull();
  });
});
