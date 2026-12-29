import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { provideRouter, withDisabledInitialNavigation } from '@angular/router';
import { applicationConfig, type Meta, type StoryObj } from '@storybook/angular-vite';
import { NEVER, throwError } from 'rxjs';
import { expect, fn, userEvent, within } from 'storybook/test';
import { ReportDialogComponent } from '@jagveerllc/platform/accounts';
import { StubAuthProvider, provideTestApp } from '@jagveerllc/platform/testing';

/** What the app's server answers. */
const answering = (
  post: HttpClient['post'],
  auth = new StubAuthProvider().signIn(),
  support = 'mailto:help@example.com'
) =>
  applicationConfig({
    providers: [
      provideTestApp({
        auth,
        config: { customization: { links: [{ key: 'support', label: 'Support', url: support }] } },
      }),
      provideRouter([], withDisabledInitialNavigation()),
      { provide: HttpClient, useValue: { post } },
    ],
  });

const meta = {
  title: 'Workspace/Report',
  render: (props) => ({
    props,
    moduleMetadata: { imports: [ReportDialogComponent] },
    template: `<app-report-dialog [heading]="heading" kind="post" itemId="p1" (closed)="closed()" />`,
  }),
  args: {
    heading: 'Report this post',
    kind: 'post',
    itemId: 'p1',
    closed: fn(),
  },
  decorators: [answering(() => NEVER)],
} satisfies Meta<ReportDialogComponent>;

export default meta;
type Story = StoryObj<ReportDialogComponent>;

export const Empty: Story = {
  async play({ canvasElement, args }) {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('dialog')).toHaveAccessibleName('Report this post');
    await expect(canvas.getByRole('radio', { name: 'Spam or a scam' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await expect(args.closed).toHaveBeenCalledTimes(1);
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const Sending: Story = {
  async play({ canvasElement, args }) {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('radio', { name: 'Harassment or hate' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Send report' }));
    await expect(canvas.getByRole('button', { name: 'Send report' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await expect(args.closed).not.toHaveBeenCalled();
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const Failed: Story = {
  decorators: [
    answering(() =>
      throwError(
        () =>
          new HttpErrorResponse({
            status: 503,
            error: {
              detail: 'Your report can’t be sent right now. Try again in a minute.',
            },
          })
      )
    ),
  ],
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('radio', { name: 'Something else' }));
    await userEvent.type(canvas.getByRole('textbox'), 'This is my photo.');
    await userEvent.click(canvas.getByRole('button', { name: 'Send report' }));
    await expect(canvas.getByRole('alert')).toHaveTextContent('Try again in a minute');
    await expect(canvas.getByRole('textbox')).toHaveValue('This is my photo.');
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const SignedOut: Story = {
  decorators: [answering(() => NEVER, new StubAuthProvider())],
  async play({ canvasElement, args }) {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('dialog')).toHaveAccessibleName('Report this post');
    await expect(canvas.getByRole('button', { name: 'Sign in to report' })).toHaveFocus();
    await userEvent.tab();
    await expect(canvas.getByRole('link', { name: 'Write the email' })).toHaveFocus();
    await expect(canvas.getByRole('textbox')).toHaveValue('help@example.com');
    await userEvent.keyboard('{Escape}');
    await expect(args.closed).toHaveBeenCalledTimes(1);
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const SignedOutWithSupportPage: Story = {
  decorators: [answering(() => NEVER, new StubAuthProvider(), 'https://help.example.com/')],
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await userEvent.tab();
    await expect(canvas.getByRole('link', { name: 'Open the support page' })).toHaveFocus();
    canvasElement.dataset['playCompleted'] = 'true';
  },
};
