import type { Meta, StoryObj } from '@storybook/angular-vite';
import { ConfirmOutletComponent } from '@jagveerllc/platform/ui';
import { ShareDialog, type ShareSource, type Sharing } from '@jagveerllc/platform/sharing';
import { NEVER, of, throwError } from 'rxjs';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

const SHARED: Sharing = {
  canManage: true,
  entries: [
    { id: '1', name: 'Grace Hopper', detail: 'Guest', level: 'comment' },
    { id: '2', name: 'Analytical Engines', detail: 'Group, 12 people', level: 'view' },
    { id: '3', name: 'Annie Easley', detail: 'Opened the link', level: 'view', fixed: true },
    {
      id: '4',
      name: 'a.person.with.a.very.long.address@engines.example.com',
      detail: 'Invited, not yet accepted',
      level: 'view',
    },
  ],
  audience: 'all',
  link: {
    url: '/links/3QK2mJ9vX0b1c2d3e4f5g6h7i8j9k0l1m2n3o4p5',
    level: 'view',
    expiresAt: '2100-01-31T12:00:00Z',
    opened: 3,
  },
  note: '3 of 10 guests in this workspace. Guests never take a seat.',
};

function source(sharing: Partial<Sharing> = {}, extra: Partial<ShareSource> = {}): ShareSource {
  return {
    title: 'How we ship on Fridays',
    description: 'Share it with others to let them view or comment.',
    levels: [
      { id: 'view', label: 'Can view' },
      { id: 'comment', label: 'Can comment' },
    ],
    audiences: [
      {
        id: 'all',
        label: 'Everyone in Engines',
        detail: 'Members can open it as their role says.',
      },
      { id: 'named', label: 'Only people named here' },
    ],
    load: () => of({ ...SHARED, ...sharing }),
    find: () =>
      of([
        { id: '5', name: 'Katherine Johnson', detail: 'Guest' },
        { id: '6', name: 'Night shift', detail: 'Group, 4 people' },
      ]),
    add: () => of({ link: 'https://engines.example.com/invitations/3QK2mJ9vX0b1c2d3' }),
    setLevel: () => of(null),
    setAudience: () => of(null),
    setLink: () => of(null),
    remove: () => of(null),
    ...extra,
  };
}

const meta = {
  title: 'Workspace/Share',
  render: (props) => ({
    props,
    moduleMetadata: { imports: [ShareDialog, ConfirmOutletComponent] },
    template: `<app-share-dialog [source]="source" (closed)="closed()" /><app-confirm-outlet />`,
  }),
  args: { source: source(), closed: fn() },
} satisfies Meta<ShareDialog>;

export default meta;
type Story = StoryObj<ShareDialog>;

export const Shared: Story = {
  async play({ canvasElement, args }) {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('combobox', { name: 'Name or email' })).toHaveFocus();
    await userEvent.click(canvas.getByRole('button', { name: 'Remove Grace Hopper' }));
    await expect(canvas.getByRole('alertdialog')).toHaveAccessibleName('Remove Grace Hopper?');
    await userEvent.keyboard('{Escape}');
    await expect(canvas.queryByRole('alertdialog')).toBeNull();
    await expect(args.closed).not.toHaveBeenCalled();
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const Finding: Story = {
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await userEvent.type(canvas.getByRole('combobox', { name: 'Name or email' }), 'night');
    await waitFor(() => expect(canvas.getAllByTestId('people-candidate')).toHaveLength(2));
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const Invited: Story = {
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await userEvent.type(canvas.getByRole('combobox', { name: 'Name or email' }), 'katherine');
    await waitFor(() => expect(canvas.getAllByTestId('people-candidate')).toHaveLength(2));
    await userEvent.keyboard('{Enter}');
    await expect(canvas.getByText(/Send this link to Katherine Johnson/)).toBeVisible();
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const LightShared: Story = {
  decorators: [
    (story) => {
      document.documentElement.dataset['theme'] = 'light';
      return story();
    },
  ],
};

/** An item that isn't shared with single people. */
export const NoPeople: Story = {
  args: {
    source: source(
      { entries: [], note: null },
      { description: undefined, levels: undefined, find: undefined }
    ),
  },
};

export const LinkOff: Story = { args: { source: source({ link: null, entries: [] }) } };
export const ReadOnly: Story = { args: { source: source({ canManage: false }) } };
export const Loading: Story = { args: { source: source({}, { load: () => NEVER }) } };
export const Failed: Story = {
  args: { source: source({}, { load: () => throwError(() => new Error()) }) },
};
