import { provideLocationMocks } from '@angular/common/testing';
import { HttpClient } from '@angular/common/http';
import { Component, inject, provideAppInitializer, signal } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { NotificationSettings, PushDevice } from '@jagveerllc/platform/notifications';
import { onOff, oneOf } from '@jagveerllc/platform/preferences';
import {
  SettingSelect,
  SettingSwitch,
  filesPage,
  settingsPages,
  workspaceSettingsPages,
} from '@jagveerllc/platform/settings';
import { AppShell, Workspaces } from '@jagveerllc/platform/shell';
import { AppRoot } from '@jagveerllc/platform/start';
import { StubAuthProvider, provideTestApp, testWorkspace } from '@jagveerllc/platform/testing';
import { applicationConfig, type Meta, type StoryObj } from '@storybook/angular-vite';
import { of } from 'rxjs';
import wire from '../../contracts/notifications-v1.json';

@Component({ imports: [AppShell], template: '<app-shell [nav]="nav" />' })
class Layout {
  protected readonly nav = [{ label: 'Stories', link: '/w/ada/stories' }];
}

/** A page of the app's own, inside the frame. */
@Component({
  imports: [SettingSelect, SettingSwitch],
  template: `
    <div class="page">
      <div class="page-header">
        <div>
          <h1 class="page-title">Reading</h1>
          <p class="page-subtitle">How stories sound and look to you.</p>
        </div>
      </div>
      <div class="card">
        <app-setting-select
          label="Speed"
          hint="How fast a story is read aloud."
          [options]="speeds"
          [preference]="speed"
        />
        <app-setting-switch
          label="Sound in the feed"
          hint="Off, a story starts silent, and you turn its sound on yourself."
          [preference]="sound"
        />
        <app-setting-switch label="Large pictures" [preference]="pictures" />
      </div>
    </div>
  `,
})
class Reading {
  protected readonly speed = oneOf('stories.speed', [0.75, 1, 1.5, 2], 1);
  protected readonly sound = onOff('feed.sound', true);
  protected readonly pictures = onOff('stories.largePictures', false);
  protected readonly speeds = [0.75, 1, 1.5, 2].map((value) => ({ value, name: `${value}x` }));
}

const FILES = {
  storedBytes: 1.5 * 1024 ** 3,
  downloadedBytes: 1.8 * 1024 ** 3,
  downloadsResetAt: '2027-01-01T00:00:00Z',
};

export default { title: 'Settings/Page' } satisfies Meta;

function story(theme: 'dark' | 'light', url: string, signedIn = true, name = 'Ada'): StoryObj {
  return {
    render: () => ({ moduleMetadata: { imports: [AppRoot] }, template: '<app-root />' }),
    decorators: [
      applicationConfig({
        providers: [
          provideTestApp({
            auth: signedIn ? new StubAuthProvider().signIn() : new StubAuthProvider(),
            config: {
              customization: {
                branding: { allowUserTheme: true, theme },
                instance: { supportedLocales: ['en-US', 'en-GB'], defaultLocale: 'en-US' },
              },
              settings: {
                ai: {
                  models: [
                    { id: 'helium', name: 'Helium', usageMultiplier: 1, default: true },
                    { id: 'neon', name: 'Neon', usageMultiplier: 2.5 },
                  ],
                },
              },
            },
          }),
          { provide: PushDevice, useValue: { state: signal('off') } },
          {
            provide: HttpClient,
            useValue: {
              get: (url: string) => of(url.endsWith('/files/usage') ? FILES : wire.choices),
              put: () => of(null),
            },
          },
          provideLocationMocks(),
          provideRouter(
            [
              { path: '', pathMatch: 'full', redirectTo: url },
              {
                path: '',
                component: Layout,
                children: [
                  settingsPages([
                    {
                      path: 'settings/notifications',
                      title: 'Notifications',
                      component: NotificationSettings,
                      data: { choices: true },
                    },
                    { path: 'settings/reading', title: 'Reading', component: Reading },
                    { path: 'settings/api-keys', title: 'API keys', component: Reading },
                    { path: 'connect', title: 'Connect an assistant', component: Reading },
                  ]),
                  {
                    path: 'w/:slug',
                    children: [
                      workspaceSettingsPages([
                        filesPage('Both count the pictures and recordings of stories.'),
                        {
                          path: 'settings/export',
                          title: 'Export',
                          component: Reading,
                          data: { needs: 'Admin' },
                        },
                      ]),
                    ],
                  },
                ],
              },
            ],
            withComponentInputBinding()
          ),
          provideAppInitializer(() => {
            document.documentElement.dataset['theme'] = theme;
            if (!signedIn) return;
            const workspaces = inject(Workspaces);
            const limits = { storage_mb: 5120, monthly_delivery_mb: 2048 };
            workspaces.setWorkspaces([
              testWorkspace({ name, slug: 'ada', entitlements: { limits } }),
            ]);
            workspaces.select('ada');
          }),
        ],
      }),
    ],
  };
}

export const DarkGeneral = story('dark', '/settings');
export const LightGeneral = story('light', '/settings');
export const DarkOwnPage = story('dark', '/settings/reading');
export const LightOwnPage = story('light', '/settings/reading');
export const DarkNotifications = story('dark', '/settings/notifications');
export const LightNotifications = story('light', '/settings/notifications');
export const DarkFiles = story('dark', '/w/ada/settings/files');
export const LightFiles = story('light', '/w/ada/settings/files');
export const LongNames = story(
  'dark',
  '/w/ada/settings',
  true,
  'The Society for the Study of Analytical Engines and Difference Machines'
);
export const Visitor = story('light', '/settings', false);
