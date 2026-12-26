import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { provideRouter, withDisabledInitialNavigation } from '@angular/router';
import { NotificationsPage } from '@jagveerllc/platform/notifications';
import { StubAuthProvider, provideTestApp } from '@jagveerllc/platform/testing';
import { type Meta, type StoryObj, applicationConfig } from '@storybook/angular-vite';
import { type Observable, of, throwError } from 'rxjs';
import { expect, within } from 'storybook/test';
import wire from '../../contracts/notifications-v1.json';

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const [mention, exported] = wire.list.items;
const LIST = {
  items: [
    { ...mention, createdAt: minutesAgo(4) },
    {
      ...mention,
      id: 'n2',
      text: 'Grace Hopper, Annie Easley and 12 others liked your post.',
      by: 'Grace Hopper',
      quote:
        'We ship on Fridays now, because the build is quick, the tests are honest and nobody has to stay late for it any more. Here is how we got there, step by step, and what we would do differently.',
      place: null,
      createdAt: minutesAgo(95),
    },
    {
      ...mention,
      id: 'n3',
      text: 'a.person.with.a.very.long.address@engines.example.com started following you.',
      by: 'a.person',
      quote: null,
      place: null,
      createdAt: minutesAgo(600),
      readAt: minutesAgo(500),
    },
    { ...exported, url: '/settings', createdAt: minutesAgo(2000) },
  ],
  nextCursor: 'more',
};

/** What the app's server answers. */
const answering = (list: () => Observable<object>) =>
  applicationConfig({
    providers: [
      provideTestApp({ auth: new StubAuthProvider().signIn() }),
      provideRouter([], withDisabledInitialNavigation()),
      {
        provide: HttpClient,
        useValue: {
          get: (url: string) => (url.endsWith('/count') ? of({ count: 0 }) : list()),
          post: () => of(null),
          put: () => of(null),
        },
      },
    ],
  });

const meta = {
  title: 'Notifications/Page',
  render: (props) => ({
    props,
    moduleMetadata: { imports: [NotificationsPage] },
    template: `<app-notifications-page
      [subtitle]="subtitle"
      [emptyText]="emptyText"
      [filters]="filters"
    />`,
  }),
  args: {
    subtitle: 'Mentions, replies and new followers.',
    emptyText: 'When somebody mentions you or answers you, it is here.',
    filters: [{ id: 'mentions', label: 'Mentions and replies', kinds: ['mention', 'reply'] }],
  },
} satisfies Meta<NotificationsPage>;

export default meta;
type Story = StoryObj<NotificationsPage>;

export const List: Story = {
  decorators: [answering(() => of(LIST))],
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await expect(await canvas.findAllByTestId('notification')).toHaveLength(4);
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const Empty: Story = {
  decorators: [answering(() => of({ items: [], nextCursor: null }))],
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole('heading', { name: 'Nothing here yet' })).toBeVisible();
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const Failed: Story = {
  decorators: [
    answering(() =>
      throwError(() => new HttpErrorResponse({ status: 503, error: { detail: 'Not now.' } }))
    ),
  ],
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole('alert')).toHaveTextContent('Could not load');
    canvasElement.dataset['playCompleted'] = 'true';
  },
};
