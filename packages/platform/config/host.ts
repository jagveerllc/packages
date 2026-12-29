import { InjectionToken } from '@angular/core';
import type { Customization } from './customization';

/** The pages of the account center that apps link to. */
export type AccountPage =
  | 'account'
  | 'billing'
  | 'usage'
  | 'upgrade'
  | 'createTeam'
  | 'manageWorkspace'
  | 'decisions'
  | 'welcome'
  | 'email';

/** `GET /api/config`: what `MapConfig()` of Jagveer.Platform.Runtime answers. Anyone can read it. */
export interface PlatformConfig<Settings = unknown> {
  app: {
    /** The instance's name, else the product's. */
    name: string;
    version: string;
  };
  /** Where people sign in, and this app's name there. */
  signIn: { authority: string; clientId: string };
  /** The account center's pages. `Workspaces.accountUrl()` adds the workspace and the way back. */
  account: Readonly<Partial<Record<AccountPage, string>>>;
  customization: Customization;
  /** Whether people can report a bug: the installation has an address for it. */
  bugReports: boolean;
  /** Support accepts text only. Never capture a screenshot or read logs. */
  textOnlyBugReports?: boolean;
  /** Bug reports go to Support with the person's account ID, and it answers there instead of by email. */
  supportAnswersBugReports?: boolean;
  /** The app's own settings. The server is trusted to write what the app's type says. */
  settings: Settings;
}

export const PLATFORM_CONFIG = new InjectionToken<PlatformConfig>('PLATFORM_CONFIG');

/** The same token with the app's own settings: `export const APP_CONFIG = platformConfigToken<Settings>();`. */
export function platformConfigToken<Settings>(): InjectionToken<PlatformConfig<Settings>> {
  return PLATFORM_CONFIG as InjectionToken<PlatformConfig<Settings>>;
}
