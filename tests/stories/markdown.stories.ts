import type { Meta, StoryObj } from '@storybook/angular-vite';
import { expect, within } from 'storybook/test';
import { Markdown } from '@jagveerllc/platform/markdown';

const README = `# A flock of birds

Each bird follows **three rules**, with \`speed\` between 1 and 3. Read [how it began](https://example.com/boids).

## The rules

1. Stay close to the others.
2. Fly the way they fly.
   - Only the *nearest seven* count.
3. Don't ~~crash~~ touch.

- [x] Wrap around the edges
- [ ] Add a hawk

> Nobody leads. The shape comes from the rules.

| Rule | Weight | What a higher number does |
| --- | --: | --- |
| Close | 0.4 | The flock is tighter and turns together |
| Same way | 1.2 | The birds turn later |

\`\`\`python
def step(sim, dt):
    positions = sim.state["positions"] + sim.state["velocities"] * dt * sim.param("speed")
\`\`\`

![The flock after 200 steps](https://example.com/flock.png)

---

<b>HTML</b> is text, and so is [this address](javascript:alert).
`;

const meta = {
  title: 'Markdown/View',
  render: (props) => ({
    props,
    moduleMetadata: { imports: [Markdown] },
    template: `<main class="p-4"><h1 class="page-title mb-4">Boids</h1>
      <app-markdown class="text-sm text-fg-2" [text]="text" /></main>`,
  }),
  args: { text: README },
} satisfies Meta<Markdown>;

export default meta;

export const Readme: StoryObj<Markdown> = {
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('heading', { name: 'A flock of birds', level: 2 })).toBeVisible();
    await expect(canvas.queryByRole('img')).toBeNull();
    canvasElement.dataset['playCompleted'] = 'true';
  },
};
