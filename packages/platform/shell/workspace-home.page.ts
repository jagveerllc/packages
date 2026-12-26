import {
  Component,
  DestroyRef,
  type OnInit,
  type WritableSignal,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Workspaces } from './workspaces';

/**
 * The page at `Workspaces.home` when `workspaceHomeGuard` can't go straight to a workspace: while a new account is being
 * set up, when the list could not be loaded, or when the person has none. Once there is one it opens the page in `returnUrl`,
 * such as an invitation, or a workspace.
 */
@Component({
  selector: 'app-workspace-home-page',
  template: `
    <div class="page">
      <div class="mx-auto flex max-w-md flex-col items-center py-16 text-center">
        @switch (state()) {
          @case ('setting-up') {
            <div class="spinner mb-6 text-accent-fg" aria-hidden="true"></div>
            <h1 class="page-title" data-testid="setting-up" aria-live="polite" i18n>
              Setting up your account…
            </h1>
            <p class="page-subtitle" i18n>This takes a few seconds for a new account.</p>
          }
          @case ('not-ready') {
            <h1 class="page-title" data-testid="not-ready" i18n>Your account isn't ready yet</h1>
            <p class="page-subtitle" i18n>
              Your workspaces haven't arrived yet. Check your account, then reload this page.
            </p>
            <div class="mt-8 flex items-center justify-center gap-2">
              @if (workspaces.accountUrl('account'); as href) {
                <a rel="noreferrer" [href]="href" class="btn btn-secondary" i18n
                  >Open your account</a
                >
              }
              <button type="button" (click)="retry()" class="btn btn-primary" i18n>
                Try again
              </button>
            </div>
          }
          @case ('error') {
            @if (workspaces.admission(); as notice) {
              <h1 class="page-title" data-testid="admission">{{ notice.title }}</h1>
              <p class="page-subtitle" role="status">{{ notice.detail }}</p>
              <button type="button" (click)="retry()" class="btn btn-primary mt-8" i18n>
                Check access
              </button>
            } @else {
              <h1 class="page-title" i18n>Your workspaces couldn't be loaded</h1>
              <p class="page-subtitle" i18n>Check your connection, then try again.</p>
              <button type="button" (click)="retry()" class="btn btn-primary mt-8" i18n>
                Try again
              </button>
            }
          }
          @case ('empty') {
            <h1 class="page-title" i18n>You aren't in any workspace</h1>
            @if (workspaces.accountUrl('account'); as href) {
              <a rel="noreferrer" [href]="href" class="btn btn-primary mt-8" i18n
                >Open your account</a
              >
            }
          }
          @default {
            <div role="status">
              <div class="spinner text-accent-fg" aria-hidden="true"></div>
              <span class="sr-only" i18n>Loading workspaces…</span>
            </div>
          }
        }
      </div>
    </div>
  `,
})
export class WorkspaceHomePage implements OnInit {
  protected readonly workspaces = inject(Workspaces);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly state: WritableSignal<
    'loading' | 'setting-up' | 'not-ready' | 'error' | 'empty'
  > = signal('loading');

  async ngOnInit(): Promise<void> {
    await this.workspaces.ensureLoaded();
    await this.settle();
  }

  protected async retry(): Promise<void> {
    this.state.set('loading');
    await this.workspaces.reload();
    await this.settle();
  }

  private async settle(): Promise<void> {
    if (this.destroyRef.destroyed) return;
    if (this.workspaces.status() === 'not-ready') {
      this.state.set('setting-up');
      const ready = await this.workspaces.waitUntilReady();
      if (this.destroyRef.destroyed) return;
      if (!ready) {
        this.state.set(this.workspaces.status() === 'error' ? 'error' : 'not-ready');
        return;
      }
    }
    if (this.workspaces.status() === 'error') {
      this.state.set('error');
      return;
    }
    const url = this.workspaces.destination(this.route.snapshot.queryParamMap.get('returnUrl'));
    if (url === null) this.state.set('empty');
    else await this.router.navigateByUrl(url, { replaceUrl: true });
  }
}
