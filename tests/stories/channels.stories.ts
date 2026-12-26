import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChannelCard } from '@jagveerllc/platform/channels';
import { ConfirmOutletComponent } from '@jagveerllc/platform/ui';
import { type Meta, type StoryObj, applicationConfig } from '@storybook/angular-vite';
import { type Observable, of, throwError } from 'rxjs';
import { expect, userEvent, within } from 'storybook/test';

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const CHANNEL = {
  format: 'slack',
  addressHint: 'hooks.slack.com/…/x9Kq',
  events: ['mention', 'reply'],
  enabled: true,
  secret: null as string | null,
  lastPostedAt: hoursAgo(3) as string | null,
  lastFailedAt: null as string | null,
  lastError: null as string | null,
};

/** What the app's server answers. */
const answering = (channel: object | null, put: () => Observable<object> = () => of(CHANNEL)) =>
  applicationConfig({
    providers: [
      {
        provide: HttpClient,
        useValue: {
          get: () => of(channel),
          put,
          post: () => of(channel),
          delete: () => of(null),
        },
      },
    ],
  });

const meta = {
  title: 'Channels/Card',
  render: (props) => ({
    props,
    moduleMetadata: { imports: [ChannelCard, ConfirmOutletComponent] },
    template: `<div class="p-4">
      <app-channel-card [heading]="heading" [path]="path" [events]="events">
        Tell a channel when somebody needs this team. Its Owners and Admins can change this.
      </app-channel-card>
    </div><app-confirm-outlet />`,
  }),
  args: {
    heading: 'Post to a channel',
    path: '/api/workspaces/engines/channel',
    events: [
      { id: 'mention', label: 'Mentions', hint: 'Somebody names the team.' },
      { id: 'reply', label: 'Replies', hint: 'Somebody answers one of the team’s posts.' },
      { id: 'report', label: 'Reports' },
    ],
  },
} satisfies Meta<ChannelCard>;

export default meta;
type Story = StoryObj<ChannelCard>;

export const New: Story = {
  decorators: [
    answering(null, () =>
      throwError(
        () =>
          new HttpErrorResponse({
            status: 400,
            error: { detail: 'Enter an address that starts with https://.' },
          })
      )
    ),
  ],
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await userEvent.selectOptions(canvas.getByLabelText('Where to post'), 'teams');
    const address = canvas.getByLabelText('Webhook address');
    await userEvent.type(address, 'http://engines.example.com{Enter}');
    await expect(canvas.getByRole('alert')).toHaveTextContent('https://');
    await expect(address).toHaveFocus();
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const Connected: Story = {
  decorators: [answering(CHANNEL)],
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Reports' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Disconnect' }));
    await expect(canvas.getByRole('alertdialog')).toHaveAccessibleName('Disconnect this?');
    await userEvent.keyboard('{Escape}');
    await expect(canvas.getByRole('button', { name: 'Disconnect' })).toHaveFocus();
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const OwnServer: Story = {
  decorators: [
    answering({
      ...CHANNEL,
      format: 'signed',
      addressHint: 'a.server.with.a.very.long.name.engines.example.com/…/hook',
      enabled: false,
      secret: 'whsec_c2VjcmV0',
      lastFailedAt: hoursAgo(1),
      lastError: 'The server answered 410. Nothing more is posted there.',
    }),
  ],
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('alert')).toHaveTextContent('Nothing more is posted there');
    await userEvent.click(canvas.getByRole('button', { name: 'Show Signing secret' }));
    canvasElement.dataset['playCompleted'] = 'true';
  },
};
