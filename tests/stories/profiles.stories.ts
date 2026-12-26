import { provideLocationMocks } from '@angular/common/testing';
import {
  HttpErrorResponse,
  type HttpInterceptorFn,
  HttpResponse,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { Component, inject, input, provideAppInitializer } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { applicationConfig, type Meta, type StoryObj } from '@storybook/angular-vite';
import { of, throwError } from 'rxjs';
import { expect, userEvent, within } from 'storybook/test';
import {
  type Profile,
  ProfileHeader,
  ProfileName,
  type ProfileSummary,
  provideProfiles,
} from '@jagveerllc/platform/profiles';
import { AppShell, Workspaces } from '@jagveerllc/platform/shell';
import { AppRoot } from '@jagveerllc/platform/start';
import { StubAuthProvider, provideTestApp, testWorkspace } from '@jagveerllc/platform/testing';

const ada = { id: 'ws_ada', kind: 'person', handle: 'ada', name: 'Ada Lovelace' };
const lab = {
  id: 'ws_lab',
  kind: 'team',
  handle: 'analytical-engines',
  name: 'Analytical Engines',
};
const helper = { id: 'agt_1', kind: 'agent', handle: 'note-taker', name: 'Note taker' };
const grace = {
  id: 'ws_grace',
  kind: 'person',
  handle: 'grace-with-a-very-long-handle-of-forty-ch',
};
const people = [ada, lab, helper, grace].map((p) => ({ name: null, picture: null, ...p }));

const more: Record<string, Partial<Profile>> = {
  ada: {
    bio: 'I write programs for machines that don’t exist yet.\nNotes on the Analytical Engine.',
    links: ['https://ada.example', 'https://notes.example/translations/menabrea'],
    followers: 1234,
    following: 56,
  },
  'analytical-engines': {
    youFollow: true,
    followers: 1,
    hidden: true,
    editUrl: 'https://a.example',
  },
  'note-taker': { team: people[1] as ProfileSummary, followers: 3 },
};

const logo =
  'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"%3E%3Cpath fill="%23385e82" d="M0 0h9v9H0z"/%3E%3C/svg%3E';

/** What the app's server answers. */
const server: HttpInterceptorFn = (req) => {
  const [, , , handle, what] = req.url.split('/');
  const profile = people.find((p) => p.handle === handle);
  const body =
    handle === 'me'
      ? { needsHandle: false, profile: people[3] }
      : what
        ? { items: people, nextCursor: 'more' }
        : profile && {
            bio: null,
            links: [],
            team: null,
            followers: 0,
            following: 0,
            youFollow: false,
            hidden: false,
            editUrl: null,
            ...profile,
            ...more[handle],
          };
  return body
    ? of(new HttpResponse({ status: 200, body }))
    : throwError(() => new HttpErrorResponse({ status: 404, url: req.url }));
};

@Component({
  imports: [ProfileHeader, ProfileName],
  template: `
    <div class="page">
      <app-profile-header #header [handle]="handle()" />
      @if (header.profile(); as profile) {
        <ul class="mt-8 divide-y divide-line border-y border-line" aria-label="Stories">
          @for (title of ['On the Engine', 'Loops']; track title) {
            <li class="flex flex-wrap items-center justify-between gap-3 py-3">
              {{ title }} <app-profile-name [profile]="profile" />
            </li>
          }
        </ul>
      }
    </div>
  `,
})
class ProfilePage {
  readonly handle = input.required<string>();
}

@Component({ imports: [AppShell], template: `<app-shell [nav]="[]" />` })
class Layout {}

const meta = { title: 'Profiles/Page' } satisfies Meta;
export default meta;

function story(theme: 'dark' | 'light', handle: string): StoryObj {
  return {
    render: () => ({ moduleMetadata: { imports: [AppRoot] }, template: '<app-root />' }),
    decorators: [
      applicationConfig({
        providers: [
          provideTestApp({
            auth: new StubAuthProvider().signIn(),
            config: { customization: { branding: { logo } } },
          }),
          provideHttpClient(withInterceptors([server])),
          provideProfiles(),
          provideLocationMocks(),
          provideRouter(
            [
              { path: '', pathMatch: 'full', redirectTo: `/u/${handle}` },
              {
                path: '',
                component: Layout,
                children: [{ path: 'u/:handle', component: ProfilePage }],
              },
            ],
            withComponentInputBinding()
          ),
          provideAppInitializer(() => {
            document.documentElement.dataset['theme'] = theme;
            inject(Workspaces).setWorkspaces([
              testWorkspace(),
              testWorkspace({ name: 'Analytical Engines', kind: 'Team', externalId: 'ws_lab' }),
            ]);
          }),
        ],
      }),
    ],
  };
}

export const DarkPerson = story('dark', 'ada');
export const LightPerson = story('light', 'ada');
export const DarkHiddenTeam = story('dark', 'analytical-engines');
export const LightHiddenTeam = story('light', 'analytical-engines');
export const DarkAgent = story('dark', 'note-taker');
export const LightAgent = story('light', 'note-taker');
export const Nobody = story('dark', 'charles');

export const Followers: StoryObj = {
  ...story('light', 'ada'),
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole('button', { name: /1,234 followers/ }));
    await expect(canvas.getByRole('dialog')).toHaveAccessibleName('Followers of @ada');
    await expect(canvas.getByRole('button', { name: 'Load more' })).toBeEnabled();
    canvasElement.dataset['playCompleted'] = 'true';
  },
};

export const Blocked: StoryObj = {
  ...story('dark', 'ada'),
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole('button', { name: 'Block' }));
    const dialog = within(canvas.getByRole('alertdialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'Block' }));
    await expect(await canvas.findByRole('heading', { name: 'You blocked @ada' })).toHaveFocus();
    canvasElement.dataset['playCompleted'] = 'true';
  },
};
