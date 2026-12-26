import { provideLocationMocks } from '@angular/common/testing';
import { Component, input, output } from '@angular/core';
import { provideRouter } from '@angular/router';
import { applicationConfig, type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import {
  Assistant,
  type AssistantConversation,
  type AssistantTurn,
  Conversations,
  TurnDetails,
} from '@jagveerllc/platform/assistant';
import { pagedList } from '@jagveerllc/platform/lists';
import { provideTestApp } from '@jagveerllc/platform/testing';

const answered: AssistantTurn = {
  id: 1,
  question: 'When do we ship, and who decides?',
  state: 'done',
  steps: [
    { label: 'Searched the workspace for “ship”' },
    { label: 'Read How we ship on Fridays' },
    { label: 'Read Notes from May', state: 'failed' },
  ],
  answer:
    'You ship **on Fridays before noon** [1]. The person on call decides [2]:\n\n' +
    '- a red build stops it,\n- everything else waits for Monday.\n\nMore in https://example.com/shipping.',
  allowedLinks: ['https://example.com/shipping'],
  sources: [
    {
      label: 'How we ship on Fridays',
      link: ['/w', 'ada', 'd', '1'],
      quote: 'We ship on Fridays, before noon.',
    },
    {
      label: 'On call',
      href: 'https://example.com/on-call',
      quote: 'Whoever is on call has the last word.',
      unverified: true,
    },
  ],
};
const working: AssistantTurn = {
  id: 2,
  question: 'Write the note for this Friday.\nKeep it short.',
  state: 'running',
  steps: [{ label: 'Read the last three notes' }, { label: 'Writing', state: 'running' }],
  answer: 'This Friday we ship the new',
};
const failed: AssistantTurn = {
  id: 3,
  question: 'And the one after?',
  state: 'failed',
  error: 'This workspace has used all of its included usage.',
  links: [{ label: 'View usage', href: 'https://example.com/usage' }],
};

/** What an app has around the two: its store with the list. */
@Component({
  selector: 'app-story-chats',
  imports: [Assistant, Conversations],
  host: { class: 'flex h-dvh flex-col sm:flex-row' },
  template: `
    <h1 class="sr-only">Assistant</h1>
    <aside class="border-line p-4 sm:w-72 sm:border-r" aria-label="Your conversations">
      <app-conversations
        [list]="list"
        active="1"
        [remove]="remove"
        (started)="restart.emit()"
        (opened)="opened.emit($event)"
      />
    </aside>
    <main class="min-h-0 min-w-0 flex-1">
      <app-assistant [turns]="turns()" [maxLength]="200" />
    </main>
  `,
})
class Chats {
  readonly turns = input.required<readonly AssistantTurn[]>();
  readonly restart = output<void>();
  readonly opened = output<string>();
  protected readonly remove = () => Promise.resolve();
  protected readonly list = pagedList<AssistantConversation>({
    fetch: () =>
      Promise.resolve({
        items: ['When do we ship, and who decides?', 'What changed since Monday?'].map(
          (title, i) => ({ id: `${i + 1}`, title, updatedAt: `2026-12-2${2 - i}T09:30:00Z` })
        ),
        nextCursor: '2',
      }),
    noun: ['conversation', 'conversations'],
  });
}

const meta = {
  title: 'Assistant/Panel',
  decorators: [
    applicationConfig({
      providers: [
        provideRouter([]),
        provideLocationMocks(),
        provideTestApp({
          config: {
            settings: {
              ai: {
                models: [
                  { id: 'helium', name: 'Helium', usageMultiplier: 1, default: true },
                  { id: 'neon', name: 'Neon', usageMultiplier: 2.5 },
                ],
              },
            },
          },
        }),
      ],
    }),
  ],
  render: (props) => ({
    props,
    moduleMetadata: { imports: [Assistant, TurnDetails] },
    template: `<main class="flex h-dvh flex-col sm:max-w-md sm:border-r sm:border-line">
      <h1 class="border-b border-line p-4 card-title">Assistant</h1>
      <app-assistant class="flex-1" [turns]="turns" [maxLength]="maxLength" [suggestions]="suggestions"
        placeholder="Ask about your documents" (ask)="ask($event)" (stop)="stop()" (retry)="retry($event)"
        (restart)="restart()">
        <p assistantIntro class="mb-4 text-fg-2">Ask about anything you can open. Answers say where they come from.</p>
        <p assistantContext class="text-xs text-fg-3">About: How we ship on Fridays</p>
        <ng-template [appTurnDetails]="turns" let-turn let-last="last">
          @if (turn.id === 1) {
            <div class="card p-3">
              <p class="font-medium text-fg">Suggested change</p>
              <button type="button" class="btn btn-secondary btn-sm mt-2">Show</button>
            </div>
          }
        </ng-template>
      </app-assistant>
    </main>`,
  }),
  args: {
    turns: [],
    maxLength: 200,
    suggestions: ['When do we ship?', 'What changed since Monday?'],
    ask: fn(),
    stop: fn(),
    retry: fn(),
    restart: fn(),
  },
} satisfies Meta<Assistant>;

export default meta;
type Story = StoryObj<Assistant>;

const finished = (canvasElement: HTMLElement) => {
  canvasElement.dataset['playCompleted'] = 'true';
};

export const Start: Story = {
  async play({ canvasElement, args }) {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: 'When do we ship?' }));
    const box = canvas.getByRole('textbox', { name: 'Your message' });
    await expect(box).toHaveFocus();
    await userEvent.keyboard(' And why?{Shift>}{Enter}{/Shift}Thanks{Enter}');
    await expect(args.ask).toHaveBeenCalledWith('When do we ship? And why?\nThanks');
    await expect(box).toHaveValue('');
    await userEvent.type(box, 'x'.repeat(190));
    await expect(canvas.getByText('10 characters left')).toBeVisible();
    finished(canvasElement);
  },
};

export const Answered: Story = {
  args: { turns: [answered] },
  async play({ canvasElement, args }) {
    const canvas = within(canvasElement);
    await expect(canvas.queryByText('Read How we ship on Fridays')).not.toBeVisible();
    await userEvent.click(canvas.getByText('3 steps'));
    await expect(canvas.getByText('Read How we ship on Fridays')).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'New conversation' }));
    await expect(args.restart).toHaveBeenCalled();
    finished(canvasElement);
  },
};

export const Working: Story = {
  args: { turns: [answered, working] },
  async play({ canvasElement, args }) {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('log')).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(canvas.getByRole('button', { name: 'Stop' }));
    await expect(args.stop).toHaveBeenCalled();
    finished(canvasElement);
  },
};

export const Failed: Story = {
  args: { turns: [answered, { ...working, state: 'stopped' }, failed] },
  async play({ canvasElement, args }) {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }));
    await expect(args.retry).toHaveBeenCalledWith(failed);
    finished(canvasElement);
  },
};

export const ReadOnly: Story = {
  render: (args) => ({
    props: args,
    moduleMetadata: { imports: [Assistant] },
    template: `<main class="h-dvh"><app-assistant [turns]="turns" [maxLength]="maxLength" [canAsk]="false" /></main>`,
  }),
  args: { turns: [answered] },
  async play({ canvasElement }) {
    await expect(within(canvasElement).queryByRole('textbox')).toBeNull();
    finished(canvasElement);
  },
};

export const SavedConversations: Story = {
  render: (args) => ({
    props: { ...args, opened: args.retry },
    moduleMetadata: { imports: [Chats] },
    template: `<app-story-chats [turns]="turns" (restart)="restart()" (opened)="opened($event)" />`,
  }),
  args: { turns: [answered] },
  async play({ canvasElement, args }) {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole('button', { name: /^What changed since Monday/ })
    );
    await expect(args.retry).toHaveBeenCalledWith('2');
    await userEvent.click(canvas.getAllByRole('button', { name: 'New conversation' })[0]);
    await expect(args.restart).toHaveBeenCalled();
    finished(canvasElement);
  },
};
