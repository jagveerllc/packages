import { provideLocationMocks } from '@angular/common/testing';
import { Component, inject, provideAppInitializer, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { AppShell, HomeScreen, type HomeScreenWay, Workspaces } from '@jagveerllc/platform/shell';
import { settingsPages } from '@jagveerllc/platform/settings';
import { AppRoot } from '@jagveerllc/platform/start';
import { StubAuthProvider, provideTestApp, testWorkspace } from '@jagveerllc/platform/testing';
import { applicationConfig, type Meta, type StoryObj } from '@storybook/angular-vite';

@Component({ imports: [AppShell], template: '<app-shell [nav]="nav" />' })
class Layout {
  protected readonly nav = [{ label: 'Stories', link: '/w/ada/stories' }];
}

/** A phone, which the browser that shows this story isn't. */
class Phone {
  readonly way = signal<HomeScreenWay>('apple');
  readonly possible = signal(true);
  readonly suggested = signal(true);
  readonly explained = signal(false);
  add(): void {
    this.explained.set(true);
  }
  close(): void {
    this.explained.set(false);
  }
  answer(): void {
    this.suggested.set(false);
  }
}

export default { title: 'Shell/Home screen' } satisfies Meta;

function story(theme: 'dark' | 'light', way: HomeScreenWay, steps: boolean): StoryObj {
  return {
    render: () => ({ moduleMetadata: { imports: [AppRoot] }, template: '<app-root />' }),
    decorators: [
      applicationConfig({
        providers: [
          provideTestApp({ auth: new StubAuthProvider().signIn() }),
          { provide: HomeScreen, useClass: Phone },
          provideLocationMocks(),
          provideRouter([
            { path: '', pathMatch: 'full', redirectTo: 'settings' },
            { path: '', component: Layout, children: [settingsPages()] },
          ]),
          provideAppInitializer(() => {
            document.documentElement.dataset['theme'] = theme;
            inject(Workspaces).setWorkspaces([testWorkspace({ name: 'Ada', slug: 'ada' })]);
            const phone = inject(HomeScreen) as unknown as Phone;
            phone.way.set(way);
            phone.explained.set(steps);
          }),
        ],
      }),
    ],
  };
}

export const DarkSuggestion = story('dark', 'apple', false);
export const LightSuggestion = story('light', 'apple', false);
export const DarkIPhone = story('dark', 'apple', true);
export const LightIPhone = story('light', 'apple', true);
export const DarkAndroid = story('dark', 'android', true);
export const LightAndroid = story('light', 'android', true);
