import { Component, inject, provideAppInitializer } from '@angular/core';
import { provideLocationMocks } from '@angular/common/testing';
import { provideRouter } from '@angular/router';
import { applicationConfig, type Meta, type StoryObj } from '@storybook/angular-vite';
import {
  CommandPalette,
  Palette,
  PaletteButton,
  type PaletteSource,
  rankBy,
} from '@jagveerllc/platform/palette';
import { Workspaces } from '@jagveerllc/platform/shell';
import { AppRoot } from '@jagveerllc/platform/start';
import { StubAuthProvider, provideTestApp, testWorkspace } from '@jagveerllc/platform/testing';
import { of } from 'rxjs';

const STORIES = [
  'The analytical engine',
  'Notes on Bernoulli numbers',
  'A loom that weaves algebra',
];

/** The palette over a page, with its button, the pages of an app, and what the app adds. */
@Component({
  imports: [CommandPalette, PaletteButton],
  template: `<main class="page flex items-center gap-2">
    <h1 class="page-title">Stories</h1>
    <app-palette-button />
    <app-command-palette [nav]="nav" [source]="source" />
  </main>`,
})
class Stories {
  protected readonly nav = [
    { label: 'Home', link: '/w/ada', exact: true },
    { label: 'Stories', link: '/w/ada/stories' },
    { label: 'Sources', link: '/w/ada/sources', keywords: 'connections' },
  ];
  protected readonly source: PaletteSource<{ stories: string[] }> = {
    find: (query) => ({ stories: of(rankBy(STORIES, (story) => story, query)) }),
    groups: (query, found) => [
      {
        name: query ? 'Stories' : 'Recent',
        items: (query ? (found?.stories ?? []) : STORIES).map((label) => ({
          key: label,
          label,
          detail: 'Ada Lovelace',
          link: '/w/ada/stories',
        })),
      },
      {
        name: 'Actions',
        items: rankBy(['New story'], (label) => label, query).map((label) => ({
          key: 'new',
          label,
          icon: 'M12 4.5v15m7.5-7.5h-15',
          run: () => {},
        })),
      },
    ],
  };
}

const meta = { title: 'Shell/Palette' } satisfies Meta;
export default meta;

function story(theme: 'dark' | 'light', show: (palette: Palette) => void): StoryObj {
  return {
    render: () => ({ moduleMetadata: { imports: [AppRoot] }, template: '<app-root />' }),
    decorators: [
      applicationConfig({
        providers: [
          provideTestApp({ auth: new StubAuthProvider().signIn() }),
          provideLocationMocks(),
          provideRouter([
            { path: '', pathMatch: 'full', redirectTo: '/w/ada/stories' },
            { path: 'w/:slug/:page', component: Stories },
          ]),
          provideAppInitializer(() => {
            document.documentElement.dataset['theme'] = theme;
            const workspaces = inject(Workspaces);
            workspaces.setWorkspaces([
              testWorkspace(),
              testWorkspace({ name: 'Analytical Engines', kind: 'Team' }),
            ]);
            show(inject(Palette));
          }),
        ],
      }),
    ],
  };
}

export const DarkOpened = story('dark', (palette) => palette.open());
export const LightOpened = story('light', (palette) => palette.open());
export const DarkFound = story('dark', (palette) => palette.open('an'));
export const LightFound = story('light', (palette) => palette.open('an'));
export const DarkNothing = story('dark', (palette) => palette.open('zebra'));
export const DarkShortcuts = story('dark', (palette) => palette.showShortcuts());
export const LightShortcuts = story('light', (palette) => palette.showShortcuts());
