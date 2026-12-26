import { Component, input, output } from '@angular/core';
import type { ShareOption } from './sharing';

/** One of a few options in a row of the share dialog. When the change fails, `undo` shows the old one again. */
@Component({
  selector: 'app-share-choice',
  template: `
    <select
      class="select h-9 w-full text-[13px]"
      [attr.aria-label]="label()"
      (change)="choose($any($event.target))"
    >
      @for (option of options(); track option.id) {
        <option [value]="option.id" [selected]="option.id === value()">{{ option.label }}</option>
      }
    </select>
  `,
})
export class ShareChoice {
  readonly label = input.required<string>();
  readonly options = input.required<readonly ShareOption[]>();
  readonly value = input.required<string>();
  readonly picked = output<{ id: string; undo: () => void }>();

  protected choose(select: HTMLSelectElement): void {
    this.picked.emit({ id: select.value, undo: () => (select.value = this.value()) });
  }
}
