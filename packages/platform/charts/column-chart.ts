import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { formatNumber } from '@jagveerllc/platform/i18n';
import { Announcer } from '@jagveerllc/platform/ui';

/** What the columns count. Several make a stack, the first at the bottom. */
export interface ChartSeries {
  readonly name: string;
  /** One of the design's six data colours. Set it when a name keeps its colour whatever else is in the chart. */
  readonly color?: 1 | 2 | 3 | 4 | 5 | 6;
  /** Only in the tooltip and the table: something that isn't part of the column's height. */
  readonly aside?: boolean;
}

/** One column, usually a day. */
export interface ChartColumn {
  /** In full: "Tue, Dec 22, 2026". */
  readonly name: string;
  /** Under the axis, where there is room: "Dec 22". */
  readonly tick: string;
  /** Zero or more for each series, in their order. */
  readonly values: readonly number[];
}

const HEIGHT = 200;
const TOP = 8;
const BOTTOM = 22;
const RIGHT = 4;
const PLOT = HEIGHT - TOP - BOTTOM;
const GAP = 2;
const WIDEST_BAR = 24;
const TOOLTIP = 176;
/** About the width of one character of the 11px labels. */
const CHARACTER = 6.5;

interface Part {
  readonly name: string;
  readonly text: string;
  readonly color: string | null;
}

/**
 * Columns over time or over a list, in plain SVG: `<app-column-chart label="Plays per day" [series]="series"
 * [columns]="days()" />`. Hovering or the arrow keys read out one column, and "Show as a table" has every number, so
 * nothing depends on colour or on a pointer.
 */
@Component({
  selector: 'app-column-chart',
  host: { class: 'block' },
  template: `
    @if (drawn().length > 1) {
      <ul class="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-2">
        @for (one of drawn(); track one.name) {
          <li class="flex items-center gap-1.5">
            <span
              class="inline-block size-2.5 rounded-sm"
              [style.background-color]="one.color"
              aria-hidden="true"
            ></span>
            {{ one.name }}
          </li>
        }
      </ul>
    }
    <div
      class="relative rounded-lg outline-offset-4"
      tabindex="0"
      role="group"
      [attr.aria-label]="summary()"
      (focus)="onFocus()"
      (blur)="active.set(null)"
      (keydown)="onKeydown($event)"
      (pointerleave)="onPointerLeave($event)"
    >
      <svg
        class="block text-[11px]"
        [attr.width]="width()"
        [attr.height]="height"
        [attr.viewBox]="'0 0 ' + width() + ' ' + height"
        aria-hidden="true"
      >
        @for (tick of scale().ticks; track tick) {
          <line
            class="stroke-line"
            [attr.x1]="left()"
            [attr.x2]="width()"
            [attr.y1]="y(tick)"
            [attr.y2]="y(tick)"
          />
          <text
            class="fill-fg-3 tabular-nums"
            [attr.x]="left() - 8"
            [attr.y]="y(tick) + 4"
            text-anchor="end"
          >
            {{ format()(tick, scale().step) }}
          </text>
        }
        @if (activeColumn(); as column) {
          <rect
            class="fill-surface-3"
            [attr.x]="column.x"
            [attr.y]="top"
            [attr.width]="band()"
            [attr.height]="plot"
            rx="3"
          />
        }
        @for (column of drawnColumns(); track $index) {
          @for (bar of column.bars; track $index) {
            <path [attr.d]="bar.path" [style.fill]="bar.color" />
          }
          @if (column.tick) {
            <text
              class="fill-fg-3"
              [attr.x]="column.tick.x"
              [attr.y]="height - 6"
              [attr.text-anchor]="column.tick.anchor"
            >
              {{ column.tick.text }}
            </text>
          }
          <rect
            fill="transparent"
            [attr.x]="column.x"
            [attr.y]="top"
            [attr.width]="band()"
            [attr.height]="height - top"
            (pointerenter)="active.set($index)"
          />
        }
      </svg>
      @if (activeColumn(); as column) {
        <div
          class="pointer-events-none absolute top-0 z-10 w-44 rounded-lg border border-line-strong bg-surface-2 px-3 py-2 text-xs shadow-pop"
          [style.left.px]="column.tooltipLeft"
          data-testid="chart-tooltip"
        >
          <p class="text-fg-3">{{ column.name }}</p>
          @for (part of column.parts; track part.name) {
            <p class="mt-0.5 flex items-center gap-2">
              @if (part.color && drawn().length > 1) {
                <span
                  class="inline-block h-0.5 w-3 rounded-full"
                  [style.background-color]="part.color"
                  aria-hidden="true"
                ></span>
              }
              <span class="font-medium text-fg tabular-nums">{{ part.text }}</span>
              <span class="text-fg-2">{{ part.name }}</span>
            </p>
          }
        </div>
      }
    </div>
    <details class="mt-3">
      <summary class="cursor-pointer text-sm text-fg-2 hover:text-fg" i18n>Show as a table</summary>
      <div class="mt-2 overflow-x-auto" tabindex="0" role="region" [attr.aria-label]="label()">
        <table class="data-table">
          <thead>
            <tr>
              <th scope="col">{{ columnsName() }}</th>
              @for (name of headings(); track $index) {
                <th scope="col" class="text-right">{{ name }}</th>
              }
            </tr>
          </thead>
          <tbody>
            @for (row of rows(); track $index) {
              <tr>
                <th scope="row">{{ row.name }}</th>
                @for (text of row.texts; track $index) {
                  <td class="text-right whitespace-nowrap text-fg tabular-nums">{{ text }}</td>
                }
              </tr>
            }
          </tbody>
        </table>
      </div>
    </details>
  `,
})
export class ColumnChart {
  /** What the chart shows: "Plays per day, UTC". */
  readonly label = input.required<string>();
  readonly series = input.required<readonly ChartSeries[]>();
  readonly columns = input.required<readonly ChartColumn[]>();
  /** What one column is, as the table's first heading. */
  readonly columnsName = input($localize`Day`);
  /**
   * A value as text. For the axis it also gets the step between two lines, so money can leave out the cents where
   * every line is a whole amount.
   */
  readonly format = input<(value: number, step?: number) => string>(count);

  protected readonly height = HEIGHT;
  protected readonly top = TOP;
  protected readonly plot = PLOT;
  protected readonly width = signal(640);
  /** The column under the pointer or chosen with the keyboard. */
  protected readonly active = signal<number | null>(null);
  private readonly announcer = inject(Announcer);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /** The series in the columns, with their place in `values` and their colour. */
  protected readonly drawn = computed(() => {
    const all = this.series().map((one, index) => ({ ...one, index }));
    const drawn = all.filter((one) => !one.aside);
    return drawn.map((one, place) => ({
      name: one.name,
      index: one.index,
      color:
        one.color || drawn.length > 1
          ? `var(--color-data-${one.color ?? (place % 6) + 1})`
          : 'var(--color-accent-fg)',
    }));
  });
  private readonly totals = computed(() =>
    this.columns().map((column) =>
      this.drawn().reduce((sum, one) => sum + amount(column.values[one.index]), 0)
    )
  );
  protected readonly scale = computed(() => niceScale(this.totals()));
  protected readonly left = computed(() => {
    const { ticks, step } = this.scale();
    const longest = Math.max(...ticks.map((tick) => this.format()(tick, step).length));
    return Math.ceil(longest * CHARACTER) + 12;
  });
  protected readonly band = computed(
    () => (this.width() - this.left() - RIGHT) / Math.max(1, this.columns().length)
  );
  protected readonly drawnColumns = computed(() => {
    const band = this.band();
    const bar = Math.min(WIDEST_BAR, Math.max(1, band * 0.7));
    const every = this.labelEvery();
    return this.columns().map((column, index) => {
      const x = this.left() + index * band;
      const parts = this.drawn().filter((one) => amount(column.values[one.index]) > 0);
      let sum = 0;
      return {
        x,
        bars: parts.map((one, place) => {
          const bottom = this.y(sum) - (place > 0 ? GAP : 0);
          sum += amount(column.values[one.index]);
          const top = Math.min(this.y(sum), bottom - 1);
          const last = place === parts.length - 1;
          return { color: one.color, path: barPath(x + (band - bar) / 2, top, bar, bottom, last) };
        }),
        tick: index % every === 0 ? this.tick(column.tick, x, band) : null,
      };
    });
  });
  protected readonly activeColumn = computed(() => {
    const index = this.active();
    const column = index === null ? undefined : this.columns()[index];
    if (index === null || !column) return null;
    const x = this.left() + index * this.band();
    const right = x + this.band() + 6;
    return {
      name: column.name,
      x,
      parts: this.parts(index),
      // Beside the column, so that it stays in view.
      tooltipLeft: right + TOOLTIP <= this.width() ? right : Math.max(0, x - TOOLTIP - 6),
    };
  });
  protected readonly headings = computed(() => [
    ...(this.drawn().length > 1 ? [$localize`Total`] : []),
    ...this.series().map((one) => one.name),
  ]);
  protected readonly rows = computed(() =>
    this.columns().map((column, index) => ({
      name: column.name,
      texts: [
        ...(this.drawn().length > 1 ? [this.totals()[index]] : []),
        ...this.series().map((_, place) => amount(column.values[place])),
      ].map((value) => this.format()(value)),
    }))
  );
  protected readonly summary = computed(() => {
    const columns = this.columns();
    if (!columns.length) return this.label();
    const totals = this.totals();
    const most = totals.indexOf(Math.max(...totals));
    const first = columns[0].name;
    const last = columns[columns.length - 1].name;
    return [
      $localize`${this.label()}:chart:, ${first}:first: to ${last}:last:.`,
      totals[most]
        ? $localize`The most is ${this.format()(totals[most])}:value:, ${columns[most].name}:column:.`
        : $localize`Nothing yet.`,
      $localize`Use the left and right arrow keys to read each one.`,
    ].join(' ');
  });

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const measure = () => {
        if (this.host.clientWidth > 0) this.width.set(Math.max(240, this.host.clientWidth));
      };
      measure();
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(measure);
      observer.observe(this.host);
      destroyRef.onDestroy(() => observer.disconnect());
    });
  }

  protected y(value: number): number {
    return TOP + PLOT * (1 - value / this.scale().top);
  }

  /** A finger always leaves when it lifts. What it touched stays until it touches something else. */
  protected onPointerLeave(event: PointerEvent): void {
    if (event.pointerType !== 'touch') this.active.set(null);
  }

  /** Focus starts on the last column that has something. */
  protected onFocus(): void {
    const totals = this.totals();
    if (this.active() !== null || !totals.length) return;
    let last = totals.length - 1;
    while (last > 0 && !totals[last]) last--;
    this.active.set(last);
  }

  protected onKeydown(event: KeyboardEvent): void {
    const last = this.columns().length - 1;
    const current = this.active() ?? last;
    const next = {
      ArrowRight: Math.min(last, current + 1),
      ArrowLeft: Math.max(0, current - 1),
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined || last < 0) return;
    event.preventDefault();
    this.active.set(next);
    const parts = this.parts(next).map((part) => `${part.text} ${part.name}`);
    this.announcer.announce(`${this.columns()[next].name}: ${parts.join(', ')}`);
  }

  private parts(index: number): Part[] {
    const values = this.columns()[index].values;
    const drawn = this.drawn();
    const several = drawn.length > 1;
    return [
      ...(several
        ? [{ name: $localize`Total`, text: this.format()(this.totals()[index]), color: null }]
        : []),
      ...this.series()
        .map((one, place) => ({
          name: one.name,
          value: amount(values[place]),
          color: drawn.find((other) => other.index === place)?.color ?? null,
        }))
        .filter((one) => !several || !one.color || one.value > 0)
        .map(({ name, value, color }) => ({ name, text: this.format()(value), color })),
    ];
  }

  /** Every how many columns a label fits under the axis. */
  private labelEvery(): number {
    const longest = Math.max(0, ...this.columns().map((column) => column.tick.length));
    return Math.max(1, Math.ceil((longest * CHARACTER + 16) / this.band()));
  }

  private tick(text: string, x: number, band: number) {
    const center = x + band / 2;
    const half = (text.length * CHARACTER) / 2;
    if (center - half < this.left()) return { text, x: this.left(), anchor: 'start' };
    if (center + half > this.width()) return { text, x: this.width(), anchor: 'end' };
    return { text, x: center, anchor: 'middle' };
  }
}

/** A count: in full, and short on the axis from 10,000 on. */
function count(value: number, step?: number): string {
  return step && value >= 10_000
    ? formatNumber(value, { notation: 'compact', maximumFractionDigits: 1 })
    : formatNumber(value);
}

function amount(value: number | undefined): number {
  return value && value > 0 && Number.isFinite(value) ? value : 0;
}

/** An axis from 0 with about four steps of 1, 2, 2.5 or 5 times a power of ten. Whole numbers get whole steps. */
function niceScale(values: readonly number[]): { step: number; top: number; ticks: number[] } {
  const most = Math.max(0, ...values);
  if (!most) return { step: 1, top: 1, ticks: [0, 1] };
  const least = values.every(Number.isInteger) ? 1 : 0;
  const rough = most / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const fits = (step: number) =>
    step >= rough * (1 - 1e-9) && step >= least && (!least || Number.isInteger(step));
  const step = [1, 2, 2.5, 5, 10, 20, 50, 100].map((factor) => factor * power).find(fits) ?? most;
  const steps = Math.ceil(most / step - 1e-9);
  const ticks = Array.from({ length: steps + 1 }, (_, i) => Number((i * step).toPrecision(12)));
  return { step, top: ticks[steps], ticks };
}

/** A bar from its top down to `bottom`, rounded at the top when it is the last of its stack. */
function barPath(x: number, top: number, width: number, bottom: number, round: boolean): string {
  const r = round ? Math.min(4, width / 2, bottom - top) : 0;
  const right = x + width;
  return `M${x},${bottom}V${top + r}Q${x},${top} ${x + r},${top}H${right - r}Q${right},${top} ${right},${top + r}V${bottom}Z`;
}
