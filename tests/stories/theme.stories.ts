import type { Meta, StoryObj } from '@storybook/angular-vite';
import { LoadErrorComponent } from '@jagveerllc/platform/ui';

/** The products' own colours: the button colour, its text, and accent text on dark and on light pages. */
const accents = {
  Arxtic: ['#06b6d4', '#22d3ee', '#03161b', '#22d3ee', '#036475'],
  Biostox: ['#00d4aa', '#2ee6bf', '#02201a', '#34e0bb', '#006853'],
  Caxadia: ['#6eb8ff', '#93cbff', '#081b25', '#93cbff', '#385e82'],
  Chaox: ['#7c3aed', '#8452f2', '#ffffff', '#a78bfa', '#6e34d3'],
  Ayrport: ['#e5162b', '#cc1024', '#ffffff', '#ff4d57', '#c40d22'],
  Xygnal: ['#ff9e68', '#ffb589', '#261002', '#ffac7d', '#7f4f34'],
} as const;

const kit = `
  <main class="page">
    <header class="page-header">
      <div>
        <p class="eyebrow">Workspace</p>
        <h1 class="page-title">Members</h1>
        <p class="page-subtitle">Everyone who can open this workspace.</p>
      </div>
      <div class="page-actions">
        <button class="btn btn-primary">Invite</button>
        <button class="btn btn-secondary">Export</button>
        <button class="btn btn-ghost">Cancel</button>
        <button class="btn btn-danger">Remove</button>
        <button class="btn btn-danger-subtle">Leave</button>
      </div>
    </header>
    <nav aria-label="Pages">
      <a class="nav-link" href="#a">Home</a>
      <a class="nav-link nav-link-active" aria-current="page" href="#b">Members</a>
    </nav>
    <div class="tabs" role="tablist" aria-label="View">
      <button class="tab tab-active" role="tab" aria-selected="true">People</button>
      <button class="tab" role="tab" aria-selected="false">Invitations</button>
    </div>
    <div class="segmented" role="group" aria-label="Period">
      <button class="segment segment-active" aria-pressed="true">Month</button>
      <button class="segment" aria-pressed="false">Year</button>
    </div>
    @for (surface of ['panel', 'card']; track surface) {
      <section [class]="surface + ' mt-4 space-y-3 p-4'">
        <h2 class="section-title">On a {{ surface }}</h2>
        <p class="text-fg">First, <span class="text-fg-2">second</span>, <span class="text-fg-3">third</span>.</p>
        <p class="rounded bg-surface-3 p-2">
          <span class="text-accent-fg">Accent</span> <span class="text-fg-3">and muted text on the third surface</span>
        </p>
        <p><a class="link" href="#c">A link in the product's colour</a> <span class="eyebrow">Eyebrow</span></p>
        <p>
          <span class="badge">Plain</span> <span class="badge badge-accent">Accent</span>
          <span class="badge badge-success">Active</span> <span class="badge badge-warning">Pending</span>
          <span class="badge badge-danger">Failed</span> <span class="badge badge-info">New</span>
        </p>
        <label class="field"><span class="label">Name</span><input class="input" value="Ada" />
          <span class="hint">As others see it.</span><span class="field-error">Enter a name.</span></label>
      </section>
    }
    <p class="notice notice-info mt-4">For your information.</p>
    <p class="notice notice-success">Saved.</p>
    <p class="notice notice-warning">Nearly full.</p>
    <p class="notice notice-danger">Something failed.</p>
    <div class="menu" role="menu" aria-label="Workspace">
      <p class="menu-label">Workspaces</p>
      <button class="menu-item" role="menuitem">Personal</button>
      <button class="menu-item menu-item-active" role="menuitem">Team</button>
    </div>
    <app-load-error class="mt-4 block" message="Could not load the members." detail="Try again later." />
    <div class="table-wrap mt-4">
      <table class="data-table"><thead><tr><th>Name</th><th>Role</th></tr></thead>
        <tbody><tr><td>Ada</td><td>Owner</td></tr></tbody></table>
    </div>
    <p><kbd class="kbd">Ctrl</kbd> <code class="code">npm ci</code></p>
  </main>`;

const meta = { title: 'Theme/Kit' } satisfies Meta;
export default meta;

function story(theme: 'dark' | 'light', product: keyof typeof accents): StoryObj {
  return {
    render: () => {
      const [accent, hover, on, dark, light] = accents[product];
      const root = document.documentElement;
      root.dataset['theme'] = theme;
      const values = {
        '--accent': accent,
        '--accent-hover': hover,
        '--on-accent': on,
        '--accent-fg': theme === 'light' ? light : dark,
      };
      for (const [name, value] of Object.entries(values)) root.style.setProperty(name, value);
      return { moduleMetadata: { imports: [LoadErrorComponent] }, template: kit };
    },
  };
}

export const DarkArxtic = story('dark', 'Arxtic');
export const DarkChaox = story('dark', 'Chaox');
export const LightArxtic = story('light', 'Arxtic');
export const LightBiostox = story('light', 'Biostox');
export const LightCaxadia = story('light', 'Caxadia');
export const LightChaox = story('light', 'Chaox');
export const LightAyrport = story('light', 'Ayrport');
export const LightXygnal = story('light', 'Xygnal');
