import type { Meta, StoryObj } from '@storybook/angular-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { ConfirmDialogComponent, Dialog } from '@jagveerllc/platform/ui';

const meta = {
  title: 'Workspace/Confirmation',
  // Render through the public selector and inputs. Packed Angular libraries
  // have compiled component definitions rather than runtime TS decorators.
  render: (props) => ({
    props,
    moduleMetadata: { imports: [ConfirmDialogComponent] },
    template: `<app-confirm-dialog [title]="title" [message]="message"
      [confirmLabel]="confirmLabel" [cancelLabel]="cancelLabel" [busy]="busy" [error]="error"
      [destructive]="destructive" (confirmed)="confirmed()" (cancelled)="cancelled()" />`,
  }),
  args: {
    title: 'Withdraw your profile?',
    message: 'People with the link will no longer see this page. You can publish it again.',
    confirmLabel: 'Withdraw profile',
    cancelLabel: 'Cancel',
    destructive: true,
    busy: false,
    error: null,
    confirmed: fn(),
    cancelled: fn(),
  },
} satisfies Meta<ConfirmDialogComponent>;

export default meta;
type Story = StoryObj<ConfirmDialogComponent>;

export const Destructive: Story = {
  async play({ canvasElement, args }) {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('alertdialog')).toHaveAccessibleName('Withdraw your profile?');
    await userEvent.click(canvas.getByRole('button', { name: 'Withdraw profile' }));
    await expect(args.confirmed).toHaveBeenCalledTimes(1);
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const Busy: Story = {
  args: { busy: true },
  async play({ canvasElement, args }) {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await userEvent.keyboard('{Escape}');
    await expect(args.cancelled).not.toHaveBeenCalled();
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const KeyboardCancel: Story = {
  args: {
    title: 'Switch workspace?',
    message: 'Your current draft is saved in this workspace.',
    confirmLabel: 'Switch workspace',
    destructive: false,
  },
  async play({ canvasElement, args }) {
    const cancel = within(canvasElement).getByRole('button', { name: 'Cancel' });
    await expect(cancel).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await expect(args.cancelled).toHaveBeenCalledTimes(1);
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const Failed: Story = {
  args: { error: 'Your profile could not be withdrawn. Try again.' },
  async play({ canvasElement }) {
    const alert = within(canvasElement).getByRole('alert');
    await expect(within(canvasElement).getByRole('alertdialog')).toContainElement(alert);
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const LongTranslation: Story = {
  args: {
    title: 'Möchten Sie das öffentliche Profil in dieser Gemeinschaft zurückziehen?',
    message: 'Ihre Mitgliedschaft und die Profile in anderen Gemeinschaften bleiben erhalten.',
    cancelLabel: 'Abbrechen',
    confirmLabel: 'Profil zurückziehen',
  },
};

/** The frame of any other dialog, with a form in it. */
export const Form: StoryObj = {
  render: () => ({
    moduleMetadata: { imports: [Dialog] },
    template: `<app-dialog heading="New project" detail="In Analytical Engines">
      <form class="contents">
        <div class="dialog-body">
          <label class="label" for="project-name">Name</label>
          <input id="project-name" class="input" />
        </div>
        <div class="dialog-footer">
          <button type="button" class="btn btn-ghost">Cancel</button>
          <button type="submit" class="btn btn-primary">Create project</button>
        </div>
      </form>
    </app-dialog>`,
  }),
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('dialog')).toHaveAccessibleName('New project');
    await expect(canvas.getByRole('dialog')).toHaveAccessibleDescription('In Analytical Engines');
    await expect(canvas.getByRole('textbox', { name: 'Name' })).toHaveFocus();
    canvasElement.dataset['playCompleted'] = 'true';
  },
};
