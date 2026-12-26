import { signal } from '@angular/core';
import { HiddenNotice } from '@jagveerllc/platform/accounts';
import { LoadMore } from '@jagveerllc/platform/lists';
import { provideTestApp } from '@jagveerllc/platform/testing';
import { CopyField } from '@jagveerllc/platform/ui';
import { type Meta, type StoryObj, applicationConfig } from '@storybook/angular-vite';
import { expect, userEvent, within } from 'storybook/test';

const meta = {
  title: 'Parts/Small',
  decorators: [applicationConfig({ providers: [provideTestApp()] })],
} satisfies Meta;
export default meta;

const show = (template: string, props: object = {}): StoryObj => ({
  render: () => ({
    props,
    moduleMetadata: { imports: [CopyField, HiddenNotice, LoadMore] },
    template: `<main class="space-y-6 p-4">${template}</main>`,
  }),
});

export const Copying: StoryObj = {
  ...show(`
    <app-copy-field label="Address for assistants" text="https://app.example.com/mcp" hint="The same for everyone." />
    <app-copy-field label="Signing secret" text="example-secret-shown-once" secret testId="secret" />
    <app-copy-field label="Command" text="example mcp add --transport http https://app.example.com/mcp" block testId="command" />
  `),
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: 'Show Signing secret' }));
    await expect(canvas.getByTestId('secret-value')).toHaveAttribute('type', 'text');
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const Hidden = show('<app-hidden-notice>Nobody else sees this comment.</app-hidden-notice>');

/** A list as its button sees it. */
const pages = (state: { loading?: boolean; error?: string } = {}) => ({
  cursor: signal<string | null>('next'),
  loadingMore: signal(state.loading ?? false),
  moreError: signal(state.error ?? ''),
  version: 1,
  more: () => Promise.resolve(),
});

export const MorePages = show(
  `
    <app-load-more [list]="ready" />
    <app-load-more [list]="ready" label="Older messages" [quiet]="true" />
    <app-load-more [list]="loading" />
    <app-load-more [list]="failed" />
  `,
  {
    ready: pages(),
    loading: pages({ loading: true }),
    failed: pages({ error: 'The server is unavailable. Try again later.' }),
  }
);
