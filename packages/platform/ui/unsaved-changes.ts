import { DOCUMENT, DestroyRef, Injectable, inject } from '@angular/core';
import type { CanDeactivateFn } from '@angular/router';
import { ConfirmService } from './confirm.service';

/** Work that would be lost when the person leaves. */
export interface UnsavedWork {
  /** Asked each time the person is about to leave. */
  dirty: () => boolean;
  /** Offers "Save and leave". Resolves to whether it was saved; if not, the person stays. */
  save?: () => Promise<boolean>;
  /** What is lost. Default: "Your unsaved changes will be lost." */
  message?: string;
}

/** Knows every piece of unsaved work on the page. Pages register with {@link trackUnsavedChanges}. */
@Injectable({ providedIn: 'root' })
export class UnsavedChanges {
  private readonly confirm = inject(ConfirmService);
  private readonly window = inject(DOCUMENT).defaultView;
  private readonly works = new Set<UnsavedWork>();

  private readonly beforeUnload = (event: BeforeUnloadEvent): void => {
    // The browser shows its own words when the tab closes or reloads.
    if (this.any()) event.preventDefault();
  };

  any(): boolean {
    return [...this.works].some((work) => work.dirty());
  }

  /** Whether to go on: true at once when nothing is unsaved, else the person's answer. */
  async confirmLeave(works: Iterable<UnsavedWork> = this.works): Promise<boolean> {
    const dirty = [...works].filter((work) => work.dirty());
    if (dirty.length === 0) return true;
    const question = {
      title: $localize`Leave without saving?`,
      message:
        dirty.find((work) => work.message)?.message ??
        $localize`Your unsaved changes will be lost.`,
      confirmLabel: $localize`Leave`,
      cancelLabel: $localize`Stay`,
    };
    if (!dirty.every((work) => work.save)) return this.confirm.ask(question);
    const answer = await this.confirm.choose({
      ...question,
      alternativeLabel: $localize`Save and leave`,
    });
    if (answer !== 'alternative') return answer === 'confirm';
    for (const work of dirty) {
      if (!(await work.save!().catch(() => false))) return false;
    }
    return true;
  }

  /** Lets go of all of it, once the person has decided to leave or it can't be saved: nothing asks again. */
  forget(): void {
    this.works.clear();
    this.window?.removeEventListener('beforeunload', this.beforeUnload);
  }

  add(work: UnsavedWork): () => void {
    // The listener keeps some browsers from restoring the page at once on Back, so it is there only when needed.
    if (this.works.size === 0) this.window?.addEventListener('beforeunload', this.beforeUnload);
    this.works.add(work);
    return () => {
      this.works.delete(work);
      if (this.works.size === 0)
        this.window?.removeEventListener('beforeunload', this.beforeUnload);
    };
  }
}

/**
 * Call it in a component's constructor or field: `private readonly draft = trackUnsavedChanges(() => this.dirty())`.
 * Closing or reloading the tab then asks first, and so does leaving a route that has {@link unsavedChangesGuard}.
 * Call `draft.confirmLeave()` before the component itself throws the work away, for example on Escape.
 */
export function trackUnsavedChanges(work: UnsavedWork | (() => boolean)): {
  confirmLeave(): Promise<boolean>;
} {
  const unsaved = inject(UnsavedChanges);
  const tracked = typeof work === 'function' ? { dirty: work } : work;
  inject(DestroyRef).onDestroy(unsaved.add(tracked));
  return { confirmLeave: () => unsaved.confirmLeave([tracked]) };
}

/** `canDeactivate: [unsavedChangesGuard]` on each route whose page tracks unsaved work. */
export const unsavedChangesGuard: CanDeactivateFn<unknown> = () => {
  const unsaved = inject(UnsavedChanges);
  return !unsaved.any() || unsaved.confirmLeave();
};
