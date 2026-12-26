import { Location } from '@angular/common';
import {
  type ApplicationConfig,
  type EnvironmentProviders,
  type Provider,
  type Type,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import {
  RouteReuseStrategy,
  type Routes,
  TitleStrategy,
  provideRouter,
  withComponentInputBinding,
  withInMemoryScrolling,
  withNavigationErrorHandler,
  withRouterConfig,
} from '@angular/router';
import { AuthService } from '@jagveerllc/platform/auth';
import { recordBrowserLog } from '@jagveerllc/platform/bug-reports';
import {
  PLATFORM_CONFIG,
  type PlatformConfig,
  applyBranding,
  isMissingFile,
  loadConfig,
  loadNewVersion,
  renderStartupError,
} from '@jagveerllc/platform/config';
import { type ApiErrorOptions, provideApi } from '@jagveerllc/platform/http';
import { configureRegion } from '@jagveerllc/platform/i18n';
import { Preferences } from '@jagveerllc/platform/preferences';
import {
  PageTitle,
  type RoutePolicy,
  WorkspaceReuse,
  Workspaces,
  catchInstallPrompt,
  instanceRoutes,
} from '@jagveerllc/platform/shell';
import { ToastService } from '@jagveerllc/platform/ui';
import { AppRoot } from './app-root';

export interface AppOptions {
  routes: Routes;
  /** Which pages the instance may open first or turn off. */
  pages: RoutePolicy;
  /** The app's own class of `Workspaces`, when it has one. */
  workspaces?: Type<Workspaces>;
  /** The app's problem types and links. */
  api?: Omit<ApiErrorOptions, 'workspaces'>;
  /** Only what this app alone has. A provider here replaces the shared one. */
  providers?: (Provider | EnvironmentProviders)[];
}

/**
 * Starts an app: reads `/api/config`, applies the instance's region and colours, and provides the router, the API
 * client, sign-in and workspaces, the same way in every app. `main.ts` has nothing else:
 *
 * `void startApp<Settings>(() => ({ routes, pages, workspaces: WorkspaceService }));`
 *
 * The function runs once the configuration is known. It may import the app's routes itself, for an app that loads
 * translations first.
 */
export async function startApp<Settings = unknown>(
  options: (config: PlatformConfig<Settings>) => AppOptions | Promise<AppOptions>
): Promise<void> {
  recordBrowserLog(window);
  catchInstallPrompt(window);
  let config: PlatformConfig<Settings>;
  try {
    config = await loadConfig<Settings>();
  } catch (error) {
    console.error('Could not load the configuration', error);
    renderStartupError(
      document.querySelector<HTMLElement>('app-root') ?? document.body,
      error instanceof Error ? error.message : String(error)
    );
    return;
  }
  configureRegion(config.customization);
  applyBranding(config.customization, document);
  let chosen: AppOptions;
  try {
    chosen = await options(config);
  } catch (error) {
    if (isMissingFile(error) && loadNewVersion(location.href)) return;
    throw error;
  }
  await bootstrapApplication(AppRoot, appConfig(config, chosen));
}

/** A page whose file is gone since a new version is there opens from the new version. Offline the app stays as it is. */
async function openAnew(url: string, toasts: ToastService): Promise<void> {
  const page = { method: 'HEAD', cache: 'no-store' } as const;
  const online = await fetch(url, page).then(
    ({ ok }) => ok,
    () => false
  );
  if (!online || !loadNewVersion(url)) {
    toasts.error($localize`This page couldn't be loaded. Check your connection and try again.`);
  }
}

/** What {@link startApp} provides, for a test of the app's routes. */
export function appConfig(config: PlatformConfig, options: AppOptions): ApplicationConfig {
  return {
    providers: [
      { provide: PLATFORM_CONFIG, useValue: config },
      provideBrowserGlobalErrorListeners(),
      provideRouter(
        instanceRoutes(options.routes, config.customization, options.pages),
        withComponentInputBinding(),
        withInMemoryScrolling({
          anchorScrolling: 'enabled',
          scrollPositionRestoration: 'enabled',
        }),
        // Staying on a page with unsaved changes after Back leaves the history as it was.
        withRouterConfig({ canceledNavigationResolution: 'computed' }),
        withNavigationErrorHandler(({ error, url }) => {
          if (!isMissingFile(error)) return;
          const { href } = new URL(inject(Location).prepareExternalUrl(url), document.baseURI);
          void openAnew(href, inject(ToastService));
        })
      ),
      { provide: TitleStrategy, useExisting: PageTitle },
      { provide: RouteReuseStrategy, useClass: WorkspaceReuse },
      provideApi({ ...options.api, workspaces: () => inject(Workspaces) }),
      ...(options.workspaces ? [{ provide: Workspaces, useExisting: options.workspaces }] : []),
      // Restores the session in the background. The guards wait for it. The person's preferences come after it.
      provideAppInitializer(() => {
        inject(Preferences).start();
        void inject(AuthService).init();
      }),
      ...(options.providers ?? []),
    ],
  };
}
