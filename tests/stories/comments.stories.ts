import { HttpClient } from '@angular/common/http';
import { Component, input, model, signal } from '@angular/core';
import { provideRouter, withDisabledInitialNavigation } from '@angular/router';
import { applicationConfig, type Meta, type StoryObj } from '@storybook/angular-vite';
import { NEVER } from 'rxjs';
import { expect, userEvent, within } from 'storybook/test';
import { CommentBox, CommentRow, type CommentView } from '@jagveerllc/platform/comments';
import { StubAuthProvider, provideTestApp } from '@jagveerllc/platform/testing';
import { ConfirmOutletComponent } from '@jagveerllc/platform/ui';

const comment = (id: string, handle: string, text: string, extra: Partial<CommentView> = {}) => ({
  id,
  author: { id: 'ws_' + handle, kind: 'person' as const, handle, name: null, picture: null },
  text,
  createdAt: '2026-12-01T12:00:00Z',
  mine: false,
  canDelete: false,
  hidden: false,
  ...extra,
});

const theirs = comment('c1', 'ada', 'The flock splits here.\n\nWhat happens with more birds?');
const own = comment('c2', 'grace', 'Try 400 of them.', { mine: true, canDelete: true });
const long = comment(
  'c3',
  'grace-with-a-very-long-handle-of-forty-ch',
  'https://example.com/' + 'a-very-long-address-'.repeat(6)
);

/** What an app does with the two parts. */
@Component({
  selector: 'app-example-comments',
  imports: [CommentBox, CommentRow, ConfirmOutletComponent],
  template: `
    <section class="page" aria-labelledby="comments-title">
      <h2 id="comments-title" class="section-title mb-3">Comments</h2>
      <app-comment-box
        [(text)]="text"
        audience="The workspace sees it, and everyone who has a secret link."
        [busy]="busy()"
        [error]="error()"
        (send)="post($event)"
      >
        <label class="flex items-center gap-2 text-sm text-fg-2"
          ><input type="checkbox" class="checkbox" /> At step 120</label
        >
      </app-comment-box>
      <ol class="mt-5 divide-y divide-line">
        @for (item of comments(); track item.id) {
          <li class="py-4">
            <app-comment-row [comment]="item" (remove)="remove(item.id)"
              ><button type="button" class="btn btn-ghost btn-sm">Step 120</button></app-comment-row
            >
          </li>
        } @empty {
          <li class="text-sm text-fg-3">No comments yet.</li>
        }
      </ol>
      <app-confirm-outlet />
    </section>
  `,
})
class ExampleComments {
  readonly text = model('');
  readonly busy = input(false);
  readonly error = input('');
  readonly start = input<CommentView[]>([]);
  private readonly changed = signal<CommentView[] | null>(null);
  protected readonly comments = () => this.changed() ?? this.start();

  protected post(text: string): void {
    this.changed.set([{ ...own, id: 'new', text }, ...this.comments()]);
    this.text.set('');
  }

  protected remove(id: string): void {
    this.changed.set(this.comments().filter((c) => c.id !== id));
  }
}

const app = (auth: StubAuthProvider) =>
  applicationConfig({
    providers: [
      provideTestApp({ auth }),
      provideRouter([], withDisabledInitialNavigation()),
      { provide: HttpClient, useValue: { post: () => NEVER } },
    ],
  });

const meta = {
  title: 'Comments/Page',
  component: ExampleComments,
  args: { start: [theirs, own, long] },
  decorators: [app(new StubAuthProvider().signIn())],
} satisfies Meta<ExampleComments>;

export default meta;
type Story = StoryObj<ExampleComments>;

export const Empty: Story = {
  args: { start: [] },
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    const box = canvas.getByRole('textbox', { name: 'Comment' });
    await expect(box).toHaveAccessibleDescription(/everyone who has a secret link/);
    await userEvent.type(box, 'The first one.');
    await userEvent.click(canvas.getByRole('button', { name: 'Post comment' }));
    await expect(canvas.getByRole('article')).toHaveTextContent('The first one.');
    await expect(box).toHaveValue('');
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const OthersAndOwn: Story = {
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByRole('button', { name: 'Report' })).toHaveLength(2);
    await userEvent.click(canvas.getByRole('button', { name: 'Delete' }));
    const dialog = within(canvas.getByRole('alertdialog', { name: 'Delete this comment?' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    await expect(canvas.getAllByRole('article')).toHaveLength(3);
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const Sending: Story = { args: { text: 'Why does it stop?', busy: true } };

export const Failed: Story = {
  args: {
    text: 'Why does it stop?',
    error: 'You comment very fast. Wait a minute, then try again.',
  },
};

export const SignedOut: Story = { decorators: [app(new StubAuthProvider())] };

export const HiddenByAModerator: Story = {
  args: { start: [{ ...own, hidden: true }, theirs] },
};
