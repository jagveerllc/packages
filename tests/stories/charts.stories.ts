import type { Meta, StoryObj } from '@storybook/angular-vite';
import { expect, userEvent, within } from 'storybook/test';
import { ColumnChart, type ChartColumn } from '@jagveerllc/platform/charts';

const days = (values: (day: number) => number[]): ChartColumn[] =>
  Array.from({ length: 30 }, (_, i) => ({
    name: `December ${i + 1}, 2026`,
    tick: `Dec ${i + 1}`,
    values: values(i),
  }));

const meta = {
  title: 'Charts/Column chart',
  render: (props) => ({
    props,
    moduleMetadata: { imports: [ColumnChart] },
    template: `<div class="p-4">
      <app-column-chart [label]="label" [series]="series" [columns]="columns" [format]="format" />
    </div>`,
  }),
  args: {
    label: 'Plays per day, UTC',
    series: [{ name: 'plays' }, { name: 'signed-in players', aside: true }],
    columns: days((i) => [(i * 7) % 23, (i * 3) % 11]),
    format: (value: number) => String(value),
  },
} satisfies Meta<ColumnChart>;

export default meta;
type Story = StoryObj<ColumnChart>;

export const OneSeries: Story = {
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await userEvent.tab();
    await expect(canvas.getByRole('group', { name: /^Plays/ })).toHaveFocus();
    await userEvent.keyboard('{Home}{ArrowRight}');
    await expect(canvas.getByTestId('chart-tooltip')).toHaveTextContent('December 2, 2026');
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const Stacked: Story = {
  args: {
    label: 'Usage per day, UTC',
    series: ['Arxtic', 'Ayrport', 'Biostox', 'Caxadia', 'Chaox', 'Xygnal'].map((name) => ({
      name,
    })),
    columns: days((i) => [0, 1, 2, 3, 4, 5].map((k) => ((i + 1) * (k + 3)) % 9)),
    format: (value, step) => (step ? `$${value}` : `$${value.toFixed(2)}`),
  },
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByText('Show as a table'));
    await expect(canvas.getByRole('region')).toBeVisible();
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const Empty: Story = {
  args: { columns: days(() => [0, 0]) },
  play({ canvasElement }) {
    canvasElement.dataset['playCompleted'] = 'true';
  },
};
