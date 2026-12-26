import { NgTemplateOutlet } from '@angular/common';
import {
  Component,
  type ElementRef,
  afterRenderEffect,
  computed,
  contentChild,
  input,
  model,
  output,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { Markdown } from '@jagveerllc/platform/markdown';
import { ModelSelect } from '@jagveerllc/platform/shell';
import { type AssistantStep, type AssistantTurn, TurnDetails } from './turn';
import { assistantWords } from './words';

/** How close to its end, in pixels, the conversation still follows what is new. */
const NEAR_END = 48;
let nextId = 0;

/**
 * A conversation with the app's AI: questions, what it did, answers with their sources, and the box to ask in with the
 * choice of model. It fills the height it is given: a panel, a drawer, or a page with `data: { layout: 'full' }`. The
 * app keeps the turns and talks to its server.
 *
 * `<app-assistant [turns]="chat.turns()" [maxLength]="8000" (ask)="chat.ask($event)" (stop)="chat.stop()"
 * (retry)="chat.retry($event)" (restart)="chat.restart()" />`
 *
 * Inside it go `assistantIntro` (before the first question), `assistantContext` (above the box: what the question is
 * about), `assistantTools` (next to the model) and a template with `appTurnDetails`.
 */
@Component({
  selector: 'app-assistant',
  imports: [Markdown, ModelSelect, NgTemplateOutlet, RouterLink],
  host: { class: 'flex h-full min-h-0 flex-col text-sm' },
  template: `
    <div
      #log
      class="relative min-h-0 flex-1 space-y-6 overflow-y-auto p-4"
      role="log"
      tabindex="0"
      [attr.aria-label]="words.conversation"
      [attr.aria-busy]="running()"
      (scroll)="onScroll()"
      data-testid="assistant-log"
    >
      @for (turn of turns(); track turn.id) {
        <article
          class="space-y-3"
          [attr.aria-label]="turn.question"
          [attr.data-state]="turn.state"
          data-testid="assistant-turn"
        >
          <p
            class="ml-auto w-fit max-w-[85%] rounded-xl bg-accent-soft px-3.5 py-2.5 wrap-anywhere whitespace-pre-wrap text-fg"
            [textContent]="turn.question"
          ></p>
          @if (turn.steps?.length) {
            <details [open]="turn.state !== 'done'" data-testid="assistant-steps">
              <summary class="w-fit cursor-pointer text-xs text-fg-3 hover:text-fg">
                {{ words.steps(turn.steps!.length) }}
              </summary>
              <ol class="mt-2 space-y-1.5 border-l border-line pl-3 text-xs">
                @for (step of turn.steps; track $index) {
                  @let state = stateOf(step, turn);
                  <li
                    class="flex items-start gap-2"
                    [class]="state === 'failed' ? 'text-danger-fg' : 'text-fg-2'"
                  >
                    @if (state === 'running') {
                      <span class="spinner size-3.5 text-accent-fg" aria-hidden="true"></span>
                    } @else {
                      <svg
                        class="mt-px size-3.5 shrink-0"
                        [class.text-success-fg]="state === 'done'"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        stroke-width="2.5"
                        aria-hidden="true"
                      >
                        <path
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          [attr.d]="
                            state === 'done' ? 'M4.5 12.75l6 6 9-13.5' : 'M6 18L18 6M6 6l12 12'
                          "
                        />
                      </svg>
                    }
                    <span class="min-w-0 wrap-anywhere"
                      ><span class="sr-only">{{ words.step[state] }} </span>{{ step.label }}</span
                    >
                  </li>
                }
              </ol>
            </details>
          }
          @if (turn.answer) {
            <app-markdown
              class="text-fg-2"
              [text]="turn.answer"
              [allowedLinks]="turn.allowedLinks ?? []"
              [headingLevel]="3"
              data-testid="assistant-answer"
            />
          }
          @if (turn.sources?.length) {
            <div data-testid="assistant-sources">
              <p class="eyebrow" [id]="id + '-sources-' + turn.id">{{ words.sources }}</p>
              <ol
                class="mt-1.5 list-decimal space-y-1.5 pl-6 text-[13px] text-fg-3"
                [attr.aria-labelledby]="id + '-sources-' + turn.id"
              >
                @for (source of turn.sources; track $index) {
                  <li class="wrap-anywhere">
                    @if (source.link) {
                      <a
                        class="link"
                        [routerLink]="source.link"
                        [queryParams]="source.queryParams"
                        >{{ source.label }}</a
                      >
                    } @else if (source.href) {
                      <a
                        class="link"
                        [href]="source.href"
                        target="_blank"
                        rel="nofollow ugc noopener noreferrer"
                        >{{ source.label }}</a
                      >
                    } @else {
                      <span class="text-fg-2">{{ source.label }}</span>
                    }
                    @if (source.unverified) {
                      <span class="badge badge-warning ml-2">{{ words.unverified }}</span>
                    }
                    @if (source.quote) {
                      <blockquote class="mt-0.5 border-l-2 border-line-strong pl-2.5">
                        {{ source.quote }}
                      </blockquote>
                    }
                  </li>
                }
              </ol>
            </div>
          }
          @if (details(); as more) {
            <ng-container
              *ngTemplateOutlet="more.template; context: { $implicit: turn, last: $last }"
            />
          }
          @switch (turn.state) {
            @case ('running') {
              <p class="flex items-center gap-2 text-xs text-fg-3">
                <span class="spinner spinner-sm text-accent-fg" aria-hidden="true"></span>
                {{ words.working }}
              </p>
            }
            @case ('stopped') {
              <p class="text-xs text-fg-3">{{ words.stopped }}</p>
            }
            @case ('failed') {
              <div class="notice notice-danger py-3" role="alert">
                <div class="min-w-0 flex-1 space-y-2">
                  <p class="wrap-anywhere">{{ turn.error || words.failed }}</p>
                  @if (turn.links?.length || $last) {
                    <p class="flex flex-wrap items-center gap-x-4 gap-y-2">
                      @if ($last) {
                        <button
                          type="button"
                          class="btn btn-secondary btn-sm"
                          (click)="retry.emit(turn)"
                          data-testid="assistant-retry"
                        >
                          {{ words.retry }}
                        </button>
                      }
                      @for (link of turn.links; track link.href) {
                        <a
                          class="link"
                          [href]="link.href"
                          target="_blank"
                          rel="noopener noreferrer"
                          >{{ link.label }}</a
                        >
                      }
                    </p>
                  }
                </div>
              </div>
            }
          }
        </article>
      } @empty {
        <ng-content select="[assistantIntro]" />
        @if (canAsk() && suggestions().length && !draft()) {
          <ul class="flex flex-col items-start gap-2" [attr.aria-label]="words.suggestions">
            @for (suggestion of suggestions(); track suggestion) {
              <li>
                <button
                  type="button"
                  class="btn btn-secondary btn-sm h-auto py-2 text-left whitespace-normal"
                  (click)="suggest(suggestion)"
                  data-testid="assistant-suggestion"
                >
                  {{ suggestion }}
                </button>
              </li>
            }
          </ul>
        }
      }
      @if (canAsk() && turns().length && !running()) {
        <button
          type="button"
          class="btn btn-ghost btn-sm -ml-2"
          (click)="restart.emit()"
          data-testid="assistant-restart"
        >
          {{ words.restart }}
        </button>
      }
    </div>
    <p class="sr-only" role="status">{{ status() }}</p>
    @if (canAsk()) {
      <form
        class="shrink-0 space-y-2 border-t border-line p-3"
        (submit)="$event.preventDefault(); send()"
      >
        <ng-content select="[assistantContext]" />
        <textarea
          #field
          class="textarea field-sizing-content max-h-48 min-h-16 resize-none"
          rows="2"
          [attr.maxlength]="maxLength()"
          [attr.aria-label]="words.message"
          [attr.aria-describedby]="id + '-hint'"
          [placeholder]="placeholder()"
          [value]="draft()"
          (input)="draft.set(field.value)"
          (keydown.enter)="onEnter($event)"
          data-testid="assistant-input"
        ></textarea>
        <p [id]="id + '-hint'" class="sr-only">{{ words.hint }}</p>
        <div class="flex flex-wrap items-center gap-2">
          <ng-content select="[assistantTools]" />
          <app-model-select [disabled]="running()" />
          <span class="ml-auto flex items-center gap-2">
            @if (left() < maxLength() / 10) {
              <span class="text-xs text-fg-3">{{ words.left(left()) }}</span>
            }
            @if (running()) {
              <button
                type="button"
                class="btn btn-secondary"
                (click)="stop.emit(); focus()"
                data-testid="assistant-stop"
              >
                {{ words.stop }}
              </button>
            } @else {
              <button
                type="submit"
                class="btn btn-primary"
                [disabled]="!draft().trim()"
                data-testid="assistant-send"
              >
                {{ words.send }}
              </button>
            }
          </span>
        </div>
      </form>
    }
  `,
})
export class Assistant {
  readonly turns = input.required<readonly AssistantTurn[]>();
  /** The longest message the server takes. */
  readonly maxLength = input.required<number>();
  /** What is in the box. */
  readonly draft = model('');
  /** Offered before the first question. A click puts one in the box, so the person can change it first. */
  readonly suggestions = input<readonly string[]>([]);
  readonly placeholder = input('');
  /** Without the box, for a conversation that can only be read. */
  readonly canAsk = input(true);
  protected readonly words = assistantWords();

  /** A new question. It has left the box. */
  readonly ask = output<string>();
  readonly stop = output<void>();
  /** Ask the last question again. */
  readonly retry = output<AssistantTurn>();
  /** Start a new conversation. */
  readonly restart = output<void>();

  protected readonly id = `assistant-${++nextId}`;
  protected readonly details = contentChild(TurnDetails);
  private readonly log = viewChild.required<ElementRef<HTMLElement>>('log');
  private readonly field = viewChild<ElementRef<HTMLTextAreaElement>>('field');
  /** Whether the person is at the end, and so wants to see what comes. */
  private atEnd = true;

  protected readonly running = computed(() =>
    this.turns().some((turn) => turn.state === 'running')
  );
  protected readonly left = computed(() => this.maxLength() - this.draft().length);
  /** For people who can't see the turn change. A failure is an alert of its own. */
  protected readonly status = computed(() => {
    const { words } = this;
    switch (this.turns().at(-1)?.state) {
      case 'running':
        return words.working;
      case 'done':
        return words.ready;
      case 'stopped':
        return words.stopped;
      default:
        return '';
    }
  });

  constructor() {
    afterRenderEffect(() => {
      const log = this.log().nativeElement;
      if (this.turns().length && this.atEnd) log.scrollTop = log.scrollHeight;
    });
  }

  /** Puts the cursor in the box. */
  focus(): void {
    this.field()?.nativeElement.focus();
  }

  protected send(): void {
    const question = this.draft().trim();
    if (!question || this.running()) return;
    this.draft.set('');
    this.atEnd = true;
    this.ask.emit(question);
    this.focus();
  }

  protected suggest(suggestion: string): void {
    this.draft.set(suggestion);
    this.focus();
  }

  protected onEnter(event: Event): void {
    const key = event as KeyboardEvent;
    // Enter also picks a word while someone writes in Japanese or Chinese.
    if (key.shiftKey || key.isComposing) return;
    event.preventDefault();
    this.send();
  }

  protected onScroll(): void {
    const log = this.log().nativeElement;
    this.atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < NEAR_END;
  }

  /** What was going on when the turn ended never finished. */
  protected stateOf(step: AssistantStep, turn: AssistantTurn): 'running' | 'done' | 'failed' {
    const state = step.state ?? 'done';
    return state === 'running' && turn.state !== 'running' ? 'failed' : state;
  }
}
