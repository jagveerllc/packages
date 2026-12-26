import { provideLocationMocks } from '@angular/common/testing';
import { NgTemplateOutlet } from '@angular/common';
import { Component, afterEveryRender, inject, provideAppInitializer } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { applicationConfig, type Meta, type StoryObj } from '@storybook/angular-vite';
import { type ApiKeyPermission, ApiKeysPage } from '@jagveerllc/platform/accounts';
import { HttpTestingController } from '@angular/common/http/testing';
import {
  AppShell,
  ConnectPage,
  LimitMeter,
  LimitNotice,
  WorkspaceHomePage,
  Workspaces,
  notFoundRoute,
  signInRoutes,
} from '@jagveerllc/platform/shell';
import { AppRoot } from '@jagveerllc/platform/start';
import { StubAuthProvider, provideTestApp, testWorkspace } from '@jagveerllc/platform/testing';

/** The whole frame of an app, as every product has it, with example pages in it. */
@Component({
  imports: [AppShell],
  template: `<app-shell [nav]="nav" [userMenu]="menu" />`,
})
class Layout {
  protected readonly nav = [
    { label: 'Home', link: '/w/ada', exact: true },
    { label: 'Stories', link: '/w/ada/stories' },
    { label: 'New', link: '/w/ada/new', badge: 12 },
    { label: 'Sources', link: '/w/ada/sources' },
  ];
  protected readonly menu = [
    {
      label: 'Profile',
      link: '/profile',
      icon: 'M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.5 20.1a7.5 7.5 0 0115 0A17.9 17.9 0 0112 21.75c-2.7 0-5.2-.6-7.5-1.65z',
    },
  ];
}

const COLOURS = ['Studies', 'Awards', 'Approvals', 'Preprints', 'Filings', 'News'];

@Component({
  imports: [NgTemplateOutlet, LimitMeter, LimitNotice],
  template: `
    <div class="page space-y-6">
      <h1 class="page-title">Stories</h1>
      <app-limit-notice what="stories" [used]="9" [limit]="10" />
      <div class="card space-y-4 p-4">
        <app-limit-meter label="Stories" [used]="9" [limit]="10" />
        <app-limit-meter label="Members" [used]="2" [limit]="null" />
      </div>
      <div class="grid gap-4 sm:grid-cols-2">
        <div class="card p-4">
          <ng-container *ngTemplateOutlet="chart" />
        </div>
        <div class="dark-area rounded-lg bg-canvas p-4">
          <ng-container *ngTemplateOutlet="chart" />
        </div>
      </div>
      <ng-template #chart>
        <h2 class="section-title">By kind</h2>
        <ul class="mt-3 space-y-2">
          @for (name of names; track name; let i = $index) {
            <li class="flex items-center gap-3 text-sm text-fg-2">
              <span
                class="h-3 rounded-sm"
                [style.width.%]="70 - i * 10"
                [style.background]="'var(--color-data-' + (i + 1) + ')'"
              ></span>
              {{ name }}
            </li>
          }
        </ul>
        <p class="mt-3 text-sm">
          <a class="link" href="#a">All kinds</a> <span class="badge badge-accent">Live</span>
          <span class="text-fg-3">since May</span>
        </p>
      </ng-template>
    </div>
  `,
})
class Page {
  protected readonly names = COLOURS;
}

@Component({
  imports: [ConnectPage],
  template: `<app-connect-page
    subtitle="Read and write stories from your assistant."
    access="Stories and sources you can open in that workspace."
    permissions="Writing is a separate permission. Sharing and members stay in the app."
    example="What changed in our stories this week?"
  />`,
})
class Connect {}

@Component({
  imports: [ApiKeysPage],
  template: `<app-api-keys-page
    [permissions]="permissions"
    example="/api/workspaces/{slug}/stories"
  />`,
})
class Keys {
  protected readonly permissions: ApiKeyPermission[] = [
    { id: 'read', label: 'Read', description: 'Read stories.' },
    { id: 'write', label: 'Write', description: 'Write and change stories.' },
    { id: 'publish', label: 'Publish', description: 'Publish stories.', disabled: true },
  ];

  constructor() {
    const backend = inject(HttpTestingController);
    const key = {
      id: 'k1',
      name: 'Morning report',
      prefix: 'stories_ab12cd',
      scopes: ['read', 'write'],
      createdAt: '2026-05-01T00:00:00Z',
      expiresAt: '2100-01-01T00:00:00Z',
      lastUsedAt: null,
      owner: 'Ada',
      mine: true,
    };
    const old = { ...key, id: 'k2', name: 'Import', owner: 'Grace', mine: false };
    const items = [key, { ...old, expiresAt: '2026-06-01T00:00:00Z' }];
    const answer = () =>
      backend.match((r) => r.url.endsWith('/api-keys')).forEach((r) => r.flush({ items }));
    afterEveryRender(() => setTimeout(answer));
  }
}

const logo =
  'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"%3E%3Ccircle cx="12" cy="12" r="10" fill="%2385e1cf"/%3E%3C/svg%3E';

const meta = { title: 'Shell/App' } satisfies Meta;
export default meta;

function story(
  theme: 'dark' | 'light',
  url: string,
  signedIn = true,
  prepare: (workspaces: Workspaces) => void = (workspaces) =>
    workspaces.setWorkspaces([
      testWorkspace(),
      testWorkspace({ name: 'Analytical Engines', kind: 'Team' }),
    ])
): StoryObj {
  return {
    render: () => ({ moduleMetadata: { imports: [AppRoot] }, template: '<app-root />' }),
    decorators: [
      applicationConfig({
        providers: [
          provideTestApp({
            auth: signedIn ? new StubAuthProvider().signIn() : new StubAuthProvider(),
            config: { customization: { branding: { logo } } },
          }),
          provideLocationMocks(),
          provideRouter(
            [
              { path: '', pathMatch: 'full', redirectTo: url },
              ...signInRoutes('Write stories together, with sources.'),
              {
                path: '',
                component: Layout,
                children: [
                  { path: 'w/:slug', component: Page, title: 'Home' },
                  { path: 'w/:slug/stories', component: Page, title: 'Stories' },
                  { path: 'connect', component: Connect, title: 'Connect an assistant' },
                  { path: 'keys', component: Keys, title: 'API keys' },
                  { path: 'home', component: WorkspaceHomePage, title: 'Workspaces' },
                  notFoundRoute(),
                ],
              },
            ],
            withComponentInputBinding()
          ),
          provideAppInitializer(() => {
            document.documentElement.dataset['theme'] = theme;
            prepare(inject(Workspaces));
          }),
        ],
      }),
    ],
  };
}

export const DarkPage = story('dark', '/w/ada/stories');
export const LightPage = story('light', '/w/ada/stories');
export const DarkConnect = story('dark', '/connect');
export const LightConnect = story('light', '/connect');
export const DarkKeys = story('dark', '/keys');
export const LightKeys = story('light', '/keys');
export const DarkNotFound = story('dark', '/no/such/page');
export const LightNotFound = story('light', '/no/such/page');
export const DarkSignIn = story('dark', '/signin', false);
export const LightSignIn = story('light', '/signin', false);
export const DarkSignInFailed = story('dark', '/auth/callback', false);
export const LightSignInFailed = story('light', '/auth/callback', false);

/** The start page, when there is no workspace to go to. */
const settingUp = (workspaces: Workspaces) => workspaces.markNotReady();
const none = (workspaces: Workspaces) => workspaces.setWorkspaces([]);
const refused = (workspaces: Workspaces) => {
  void workspaces.reload();
  inject(HttpTestingController)
    .expectOne('/api/workspaces')
    .flush({ type: 'forbidden' }, { status: 403, statusText: 'Forbidden' });
  workspaces.ensureLoaded = () => Promise.resolve();
};
const late = (workspaces: Workspaces) => {
  workspaces.markNotReady();
  workspaces.waitUntilReady = () => Promise.resolve(false);
};
export const DarkSettingUp = story('dark', '/home', true, settingUp);
export const LightSettingUp = story('light', '/home', true, settingUp);
export const DarkNotReady = story('dark', '/home', true, late);
export const LightNotReady = story('light', '/home', true, late);
export const DarkNotLoaded = story('dark', '/home', true, refused);
export const LightNotLoaded = story('light', '/home', true, refused);
export const DarkNoWorkspace = story('dark', '/home', true, none);
export const LightNoWorkspace = story('light', '/home', true, none);
