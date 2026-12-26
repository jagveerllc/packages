import { NgTemplateOutlet } from '@angular/common';
import { Component, DOCUMENT, computed, inject, input } from '@angular/core';
import { parseMarkdown } from './parse';

/** The view's own words. Read when it is created, once the language is known. */
const markdownWords = () => ({
  code: $localize`Code`,
  table: $localize`Table`,
  image: (alt: string) => (alt ? $localize`Image: ${alt}:alt:` : $localize`Image`),
  done: $localize`Done:`,
  toDo: $localize`To do:`,
});

/**
 * Markdown that a person or a model wrote: `<app-markdown [text]="simulation.readme" />`. It is GitHub's Markdown with
 * tables and tick boxes, drawn as Angular nodes and never as HTML. HTML in it shows as text, only web and mail
 * addresses become links, and an image is a link to itself, so nothing loads from another site and nobody learns who
 * read it. It takes the size and colour of the text around it.
 */
@Component({
  selector: 'app-markdown',
  imports: [NgTemplateOutlet],
  host: { class: 'block space-y-[0.75em] leading-relaxed wrap-anywhere' },
  template: `
    <ng-container [ngTemplateOutlet]="list" [ngTemplateOutletContext]="{ $implicit: nodes() }" />
    <ng-template #list let-nodes>
      @for (node of nodes; track $index) {
        @switch (node.kind) {
          @case ('text') {
            <span>{{ node.text }}</span>
          }
          @case ('paragraph') {
            <p><ng-container *ngTemplateOutlet="list; context: { $implicit: node.children }" /></p>
          }
          @case ('strong') {
            <strong class="font-semibold text-fg"
              ><ng-container *ngTemplateOutlet="list; context: { $implicit: node.children }"
            /></strong>
          }
          @case ('em') {
            <em
              ><ng-container *ngTemplateOutlet="list; context: { $implicit: node.children }"
            /></em>
          }
          @case ('del') {
            <del
              ><ng-container *ngTemplateOutlet="list; context: { $implicit: node.children }"
            /></del>
          }
          @case ('code') {
            <code class="code">{{ node.text }}</code>
          }
          @case ('break') {
            <br />
          }
          @case ('link') {
            <ng-container *ngTemplateOutlet="link; context: { $implicit: node }" />
          }
          @case ('image') {
            <ng-container
              *ngTemplateOutlet="link; context: { $implicit: node, label: words.image(node.alt) }"
            />
          }
          @case ('heading') {
            <div
              role="heading"
              class="pt-[0.5em] font-display leading-snug font-semibold text-fg first:pt-0"
              [class]="node.level === 1 ? 'text-[1.35em]' : node.level === 2 ? 'text-[1.15em]' : ''"
              [attr.aria-level]="headingLevel() + node.level - 1"
            >
              <ng-container *ngTemplateOutlet="list; context: { $implicit: node.children }" />
            </div>
          }
          @case ('list') {
            @if (node.ordered) {
              <ol class="list-decimal space-y-1 pl-[1.75em]" [attr.start]="node.start">
                <ng-container *ngTemplateOutlet="items; context: { $implicit: node.items }" />
              </ol>
            } @else {
              <ul class="list-disc space-y-1 pl-[1.5em]">
                <ng-container *ngTemplateOutlet="items; context: { $implicit: node.items }" />
              </ul>
            }
          }
          @case ('quote') {
            <blockquote class="space-y-[0.75em] border-l-2 border-line-strong pl-4 text-fg-3">
              <ng-container *ngTemplateOutlet="list; context: { $implicit: node.children }" />
            </blockquote>
          }
          @case ('code-block') {
            <pre
              class="overflow-x-auto rounded-lg border border-line bg-surface-2 px-4 py-3 font-mono text-[0.85em] text-fg"
              tabindex="0"
              role="group"
              [attr.aria-label]="words.code"
            ><code>{{ node.text }}</code></pre>
          }
          @case ('html') {
            <p class="whitespace-pre-wrap">{{ node.text }}</p>
          }
          @case ('table') {
            <div
              class="overflow-x-auto rounded-lg border border-line"
              tabindex="0"
              role="group"
              [attr.aria-label]="words.table"
            >
              <table class="data-table wrap-normal">
                <thead>
                  <tr>
                    @for (cell of node.head; track $index) {
                      <th scope="col" [style.text-align]="cell.align">
                        <ng-container
                          *ngTemplateOutlet="list; context: { $implicit: cell.children }"
                        />
                      </th>
                    }
                  </tr>
                </thead>
                <tbody>
                  @for (row of node.rows; track $index) {
                    <tr>
                      @for (cell of row; track $index) {
                        <td [style.text-align]="cell.align">
                          <ng-container
                            *ngTemplateOutlet="list; context: { $implicit: cell.children }"
                          />
                        </td>
                      }
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
          @case ('rule') {
            <hr class="border-line" />
          }
        }
      }
    </ng-template>
    <ng-template #items let-items>
      @for (item of items; track $index) {
        <li class="space-y-1" [class.list-none]="item.done !== null">
          @if (item.done !== null) {
            <span class="sr-only">{{ item.done ? words.done : words.toDo }} </span>
            <span class="mr-2 -ml-[1.4em]" aria-hidden="true">{{ item.done ? '☑' : '☐' }}</span>
          }
          <ng-container *ngTemplateOutlet="list; context: { $implicit: item.children }" />
        </li>
      }
    </ng-template>
    <ng-template #link let-link let-label="label">
      @if (link.href) {
        <a
          class="link underline"
          [href]="link.href"
          target="_blank"
          rel="nofollow ugc noopener noreferrer"
          ><ng-container *ngTemplateOutlet="list; context: { $implicit: link.children }" />{{
            label
          }}</a
        >
      } @else {
        <span
          ><ng-container *ngTemplateOutlet="list; context: { $implicit: link.children }" />{{
            label
          }}</span
        >
        @if (link.address) {
          <span> ({{ link.address }})</span>
        }
      }
    </ng-template>
  `,
})
export class Markdown {
  readonly text = input.required<string | null>();
  /** The addresses that may become links, for text a model wrote. The others stay text. Null: every address. */
  readonly allowedLinks = input<readonly string[] | null>(null);
  /** The level of a `#` heading: one below the heading it stands under. */
  readonly headingLevel = input(2);
  protected readonly words = markdownWords();

  private readonly document = inject(DOCUMENT);
  protected readonly nodes = computed(() =>
    parseMarkdown(this.text() ?? '', {
      allowedLinks: this.allowedLinks(),
      entity: (entity) => this.character(entity),
    })
  );

  private character(entity: string): string {
    // The browser's own list of names. A textarea never makes elements of what is in it.
    const field = this.document.createElement('textarea');
    field.innerHTML = entity;
    return field.value;
  }
}
