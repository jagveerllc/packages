import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ColumnChart, type ChartColumn, type ChartSeries } from '@jagveerllc/platform/charts';
import { Announcer } from '@jagveerllc/platform/ui';

@Component({
  imports: [ColumnChart],
  template: `<app-column-chart
    label="Plays per day"
    [series]="series()"
    [columns]="columns()"
    [format]="format()"
  />`,
})
class Host {
  readonly series = signal<ChartSeries[]>([{ name: 'plays' }]);
  readonly columns = signal<ChartColumn[]>(days([3], [0], [7]));
  readonly format = signal<(value: number, step?: number) => string>((value) => String(value));
}

const days = (...values: number[][]): ChartColumn[] =>
  values.map((one, i) => ({ name: `December ${i + 1}`, tick: `Dec ${i + 1}`, values: one }));

async function show(change: (host: Host) => void = () => undefined) {
  const fixture = TestBed.createComponent(Host);
  change(fixture.componentInstance);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const texts = (selector: string) =>
    [...root.querySelectorAll(selector)].map((x) => x.textContent.replace(/\s+/g, ' ').trim());
  return {
    fixture,
    root,
    texts,
    chart: root.querySelector<HTMLElement>('[role="group"]')!,
    bars: () => [...root.querySelectorAll('path')],
    lines: () => texts('svg text[text-anchor="end"]').filter((x) => !x.startsWith('Dec')),
    async press(key: string) {
      const event = new KeyboardEvent('keydown', { key, cancelable: true });
      this.chart.dispatchEvent(event);
      await fixture.whenStable();
      return event.defaultPrevented;
    },
  };
}

describe('ColumnChart', () => {
  it('draws a bar for every column with something, on whole steps', async () => {
    const page = await show();
    expect(page.bars()).toHaveLength(2);
    expect(page.bars()[0].style.fill).toBe('var(--color-accent-fg)');
    expect(page.lines()).toEqual(['0', '2', '4', '6', '8']);
    expect(page.chart.getAttribute('aria-label')).toBe(
      'Plays per day, December 1 to December 3. The most is 7, December 3. Use the left and right arrow keys to read each one.'
    );
  });

  it('shows the column under the pointer, and keeps the one that was tapped', async () => {
    const page = await show();
    const point = async (type: string, pointerType: string, target: Element) => {
      target.dispatchEvent(new PointerEvent(type, { pointerType }));
      await page.fixture.whenStable();
    };
    const column = page.root.querySelectorAll('rect[fill="transparent"]')[1];
    await point('pointerenter', 'mouse', column);
    expect(page.texts('[data-testid="chart-tooltip"] p')[0]).toBe('December 2');
    await point('pointerleave', 'mouse', page.chart);
    expect(page.texts('[data-testid="chart-tooltip"]')).toEqual([]);

    await point('pointerenter', 'touch', column);
    await point('pointerleave', 'touch', page.chart);
    page.chart.dispatchEvent(new FocusEvent('focus'));
    await page.fixture.whenStable();
    expect(page.texts('[data-testid="chart-tooltip"] p')[0]).toBe('December 2');
  });

  it('never counts in halves, and lets money have cents', async () => {
    expect((await show((h) => h.columns.set(days([1])))).lines()).toEqual(['0', '1']);
    expect((await show((h) => h.columns.set(days([0.9])))).lines()).toEqual([
      '0',
      '0.25',
      '0.5',
      '0.75',
      '1',
    ]);
  });

  it('has an axis when there is nothing yet', async () => {
    const page = await show((h) => h.columns.set(days([0], [Number.NaN])));
    expect(page.bars()).toHaveLength(0);
    expect(page.lines()).toEqual(['0', '1']);
    expect(page.chart.getAttribute('aria-label')).toContain('Nothing yet.');
  });

  it('reads out one column at a time with the arrow keys', async () => {
    const announce = vi.spyOn(TestBed.inject(Announcer), 'announce');
    const page = await show((h) => h.columns.set(days([3], [5], [0])));
    page.chart.dispatchEvent(new FocusEvent('focus'));
    await page.fixture.whenStable();
    // The last day with something.
    expect(page.texts('[data-testid="chart-tooltip"]')).toEqual(['December 25plays']);
    expect(await page.press('ArrowLeft')).toBe(true);
    expect(page.texts('[data-testid="chart-tooltip"]')).toEqual(['December 13plays']);
    expect(announce).toHaveBeenLastCalledWith('December 1: 3 plays');
    await page.press('ArrowLeft');
    expect(page.texts('[data-testid="chart-tooltip"]')).toEqual(['December 13plays']);
    await page.press('End');
    expect(announce).toHaveBeenLastCalledWith('December 3: 0 plays');
    expect(await page.press('a')).toBe(false);
    page.chart.dispatchEvent(new FocusEvent('blur'));
    await page.fixture.whenStable();
    expect(page.texts('[data-testid="chart-tooltip"]')).toEqual([]);
  });

  it('stacks several series, with a legend and a total', async () => {
    const page = await show((h) => {
      h.series.set([
        { name: 'Chaox', color: 4 },
        { name: 'Arxtic' },
        { name: 'people', aside: true },
      ]);
      h.columns.set(days([1, 2, 9], [0, 4, 1]));
    });
    expect(page.texts('li')).toEqual(['Chaox', 'Arxtic']);
    expect(page.bars().map((bar) => bar.style.fill)).toEqual([
      'var(--color-data-4)',
      'var(--color-data-2)',
      'var(--color-data-2)',
    ]);
    // The nine people aren't part of the height.
    expect(page.lines().at(-1)).toBe('4');
    await page.press('Home');
    expect(page.texts('[data-testid="chart-tooltip"] p')).toEqual([
      'December 1',
      '3Total',
      '1Chaox',
      '2Arxtic',
      '9people',
    ]);
    // A series with nothing that day is left out.
    await page.press('End');
    expect(page.texts('[data-testid="chart-tooltip"] p')).toEqual([
      'December 2',
      '4Total',
      '4Arxtic',
      '1people',
    ]);
  });

  it('has every number in a table', async () => {
    const page = await show((h) => {
      h.series.set([{ name: 'Plays' }, { name: 'Players', aside: true }]);
      h.columns.set(days([12, 4], [0, 0]));
    });
    expect(page.texts('thead th')).toEqual(['Day', 'Plays', 'Players']);
    expect(page.texts('tbody tr')).toEqual(['December 1124', 'December 200']);
  });

  it('labels only as many columns as fit', async () => {
    const page = await show((h) =>
      h.columns.set(days(...Array.from({ length: 31 }, (_, i) => [i])))
    );
    const labels = page.texts('svg text').filter((x) => x.startsWith('Dec'));
    expect(labels[0]).toBe('Dec 1');
    expect(labels.length).toBeGreaterThan(3);
    expect(labels.length).toBeLessThan(13);
  });

  it('passes the step to the axis only, so it can leave out cents', async () => {
    const page = await show((h) => {
      h.columns.set(days([80]));
      h.format.set((value, step) => (step === undefined ? value.toFixed(2) : `$${value}`));
    });
    expect(page.lines()).toEqual(['$0', '$20', '$40', '$60', '$80']);
    expect(page.texts('tbody td')).toEqual(['80.00']);
  });
});
