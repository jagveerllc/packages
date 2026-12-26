import { Directive, TemplateRef, inject, input } from '@angular/core';
import type { Params } from '@angular/router';
import type { ToastLink } from '@jagveerllc/platform/ui';

/** Something the assistant did before it answered: read a page, ran a check. */
export interface AssistantStep {
  label: string;
  /** Without one it is done. */
  state?: 'running' | 'done' | 'failed';
}

/** What an answer rests on: a page of the app (`link`), or an address elsewhere (`href`). */
export interface AssistantSource {
  label: string;
  link?: string | readonly unknown[];
  queryParams?: Params;
  href?: string;
  quote?: string | null;
  /** The quote isn't in the source as the model gave it. */
  unverified?: boolean;
}

/** One question and what came of it. An app adds fields of its own and shows them with `appTurnDetails`. */
export interface AssistantTurn {
  id: string | number;
  question: string;
  state: 'running' | 'done' | 'stopped' | 'failed';
  steps?: readonly AssistantStep[];
  /** Markdown, as far as it has come. */
  answer?: string | null;
  /** The addresses that may be links in the answer: ones the person gave or the assistant read. */
  allowedLinks?: readonly string[];
  /** In the order of their numbers in the answer. */
  sources?: readonly AssistantSource[];
  /** For a turn that failed: what to tell the person, and where they can do something about it. */
  error?: string | null;
  links?: readonly ToastLink[];
}

/**
 * What the app shows under each answer, such as code to apply or a change to approve:
 *
 * `<ng-template [appTurnDetails]="turns()" let-turn let-last="last"> … </ng-template>`
 */
@Directive({ selector: 'ng-template[appTurnDetails]' })
export class TurnDetails<T extends AssistantTurn> {
  /** The same turns as the assistant's, so that `let-turn` has their type. */
  readonly turns = input.required<readonly T[]>({ alias: 'appTurnDetails' });
  readonly template = inject<TemplateRef<{ $implicit: T; last: boolean }>>(TemplateRef);

  static ngTemplateContextGuard<T extends AssistantTurn>(
    _: TurnDetails<T>,
    context: unknown
  ): context is { $implicit: T; last: boolean } {
    return !!context;
  }
}
