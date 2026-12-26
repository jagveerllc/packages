import { HttpClient, httpResource } from '@angular/common/http';
import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { HiddenNotice, ReportButton } from '@jagveerllc/platform/accounts';
import { AuthService } from '@jagveerllc/platform/auth';
import { errorMessage, inlineErrors, isNotFound } from '@jagveerllc/platform/http';
import { RegionNumberPipe } from '@jagveerllc/platform/i18n';
import { PageTitle, Workspaces } from '@jagveerllc/platform/shell';
import { Announcer, ConfirmService, LoadErrorComponent } from '@jagveerllc/platform/ui';
import { FollowList } from './follow-list';
import { type Profile, profileName } from './profile';
import { ProfileName, ProfilePicture } from './profile-name';

/**
 * The top of the page at `/u/:handle`: who it is, their followers, and the buttons to follow, block and report them or
 * to edit your own. It names the page, leads an old handle to the new address, and says when there is nobody. Below it
 * the app shows what they made:
 *
 * ```html
 * <app-profile-header #header [handle]="handle()" />
 * @if (header.profile(); as profile) { <app-posts [authorId]="profile.id" /> }
 * ```
 *
 * What is inside the element stands among the buttons.
 */
@Component({
  selector: 'app-profile-header',
  imports: [
    FollowList,
    HiddenNotice,
    LoadErrorComponent,
    RegionNumberPipe,
    ProfileName,
    ProfilePicture,
    ReportButton,
  ],
  host: { class: 'block' },
  template: `
    @if (blocked()) {
      <div class="card p-8 text-center">
        <h1 class="page-title wrap-anywhere outline-none" tabindex="-1" i18n>
          You blocked &#64;{{ handle() }}
        </h1>
        <p class="mt-2 text-fg-2" i18n>
          Neither of you sees the other in any app. Your profile in your account lists everyone you
          blocked.
        </p>
        <button
          type="button"
          class="btn btn-secondary mt-5"
          [attr.aria-disabled]="busy() || null"
          (click)="unblock()"
          i18n
        >
          Unblock
        </button>
      </div>
    } @else if (profile(); as p) {
      @if (p.hidden) {
        <app-hidden-notice class="mb-6" i18n
          >Nobody else sees this profile or what it published.</app-hidden-notice
        >
      }
      <div class="flex flex-wrap items-start gap-x-5 gap-y-4">
        <app-profile-picture [profile]="p" class="size-20 text-2xl" />
        <div class="min-w-0 flex-1 basis-60">
          <h1 class="page-title wrap-anywhere outline-none" tabindex="-1">{{ name() }}</h1>
          <div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-fg-3">
            @if (p.name) {
              <span class="wrap-anywhere">&#64;{{ p.handle }}</span>
            }
            @if (p.kind !== 'person') {
              <span class="badge">{{ p.kind === 'team' ? words.team : words.agent }}</span>
            }
            @if (p.team; as team) {
              <ng-container i18n>of <app-profile-name [profile]="team" /></ng-container>
            }
          </div>
          @if (p.bio) {
            <p class="mt-3 max-w-prose whitespace-pre-line wrap-anywhere text-fg-2">{{ p.bio }}</p>
          }
          @if (p.links.length) {
            <ul
              class="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm"
              aria-label="Links"
              i18n-aria-label
            >
              @for (link of p.links; track link) {
                <li class="min-w-0">
                  <a
                    class="link wrap-anywhere"
                    [href]="link"
                    target="_blank"
                    rel="nofollow ugc noopener noreferrer"
                    >{{ short(link) }}</a
                  >
                </li>
              }
            </ul>
          }
          <div class="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <button type="button" class="text-fg-2 hover:text-fg" (click)="list.set('followers')">
              @if (p.followers === 1) {
                <ng-container i18n
                  ><span class="font-semibold text-fg">1</span> follower</ng-container
                >
              } @else {
                <ng-container i18n
                  ><span class="font-semibold text-fg">{{ p.followers | regionNumber }}</span>
                  followers</ng-container
                >
              }
            </button>
            @if (p.kind !== 'team') {
              <button
                type="button"
                class="text-fg-2 hover:text-fg"
                (click)="list.set('following')"
                i18n
              >
                <span class="font-semibold text-fg">{{ p.following | regionNumber }}</span>
                following
              </button>
            }
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          @if (editUrl(); as url) {
            <a class="btn btn-secondary" rel="noreferrer" [href]="url" i18n>Edit profile</a>
          }
          @if (!mine()) {
            <!-- Not disabled while it is sent: that would drop the keyboard's focus. -->
            <button
              type="button"
              [class]="p.youFollow ? 'btn btn-secondary' : 'btn btn-primary'"
              [attr.aria-disabled]="busy() || null"
              (click)="follow(p)"
            >
              {{ p.youFollow ? words.unfollow : words.follow }}
            </button>
          }
          <ng-content />
          @if (!p.editUrl && auth.isAuthenticated()) {
            <app-report-button
              [heading]="words.report(p.handle!)"
              label="Report"
              i18n-label
              [kind]="p.kind === 'agent' ? 'agent' : 'profile'"
              [itemId]="p.id"
              [buttonClass]="'btn btn-ghost'"
            />
            <button
              type="button"
              class="btn btn-ghost"
              [attr.aria-disabled]="busy() || null"
              (click)="block(p)"
              i18n
            >
              Block
            </button>
          }
        </div>
      </div>
    } @else if (missing()) {
      <div class="card p-8 text-center">
        <h1 class="page-title wrap-anywhere" i18n>There is no &#64;{{ handle() }} here</h1>
        <p class="mt-2 text-fg-2" i18n>
          The handle may be misspelled, or they have nothing public in this app.
        </p>
      </div>
    } @else if (page.error()) {
      <app-load-error
        message="Could not load this profile."
        i18n-message
        [detail]="problem()"
        (retry)="page.reload()"
      />
    } @else {
      <p class="flex items-center gap-2 text-sm text-fg-3" role="status">
        <span class="spinner spinner-sm" aria-hidden="true"></span>
        <ng-container i18n>Loading…</ng-container>
      </p>
    }

    @if (profile()?.handle; as known) {
      @if (list(); as kind) {
        <app-follow-list [handle]="known" [kind]="kind" (closed)="list.set(null)" />
      }
    }
  `,
})
export class ProfileHeader {
  /** From the address: theirs, now or before. */
  readonly handle = input.required<string>();

  protected readonly words = {
    team: $localize`Team`,
    agent: $localize`Agent`,
    follow: $localize`Follow`,
    unfollow: $localize`Unfollow`,
    report: (handle: string) => $localize`Report @${handle}:handle:`,
  };
  protected readonly auth = inject(AuthService);
  protected readonly workspaces = inject(Workspaces);
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly confirm = inject(ConfirmService);
  private readonly announcer = inject(Announcer);
  private readonly injector = inject(Injector);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  // What a page shows depends on who is looking.
  private readonly viewer = computed(() => (this.auth.loading() ? undefined : this.auth.userId()));
  protected readonly page = httpResource<Profile>(() =>
    this.viewer() === undefined ? undefined : { url: this.address(), ...inlineErrors() }
  );
  protected readonly blocked = linkedSignal({ source: this.handle, computation: () => false });
  protected readonly list = linkedSignal({
    source: this.handle,
    computation: (): 'followers' | 'following' | null => null,
  });
  protected readonly busy = signal(false);

  /** Null while it loads, and when there is nobody to show. */
  readonly profile = computed(() =>
    !this.blocked() && this.page.hasValue() ? this.page.value() : null
  );
  protected readonly name = computed(() => {
    const profile = this.profile();
    return profile ? profileName(profile) : '';
  });
  protected readonly missing = computed(() => isNotFound(this.page.error()));
  protected readonly problem = computed(() => errorMessage(this.page.error()));

  /** The person's own page. A Team is followed also by the people in it. */
  protected readonly mine = computed(() => {
    const profile = this.profile();
    return !!profile?.editUrl && profile.kind === 'person';
  });
  protected readonly editUrl = computed(() => {
    const profile = this.profile();
    if (!profile?.editUrl) return null;
    const team = profile.kind === 'agent' ? profile.team?.id : profile.id;
    const role = this.workspaces.workspaces().find((w) => w.externalId === team)?.role;
    return this.mine() || role === 'Owner' || role === 'Admin'
      ? this.workspaces.accountLink(profile.editUrl)
      : null;
  });

  constructor() {
    const title = inject(PageTitle);
    effect(() => {
      const profile = this.profile();
      if (!profile) return;
      title.set(profile.name ? `${profile.name} (@${profile.handle})` : this.name());
      if (profile.handle && profile.handle !== this.handle()) {
        const url = this.router.url.replace(/^\/u\/[^/?#]+/, `/u/${profile.handle}`);
        void this.router.navigateByUrl(url, { replaceUrl: true });
      }
    });
  }

  protected short(link: string): string {
    return link.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '');
  }

  protected async follow({ youFollow, handle }: Profile): Promise<void> {
    if (!this.auth.isAuthenticated()) return this.auth.login();
    if (!(await this.send(youFollow ? 'DELETE' : 'PUT', 'follow'))) return;
    this.page.value.update(
      (p) => p && { ...p, youFollow: !youFollow, followers: p.followers + (youFollow ? -1 : 1) }
    );
    this.announcer.announce(
      youFollow
        ? $localize`You unfollowed @${handle}:handle:.`
        : $localize`You follow @${handle}:handle:.`
    );
  }

  protected async block({ handle }: Profile): Promise<void> {
    const sure = await this.confirm.ask({
      title: $localize`Block @${handle}:handle:?`,
      message: $localize`Neither of you will see the other in any app, and you no longer follow each other. They aren’t told.`,
      confirmLabel: $localize`Block`,
    });
    if (sure && (await this.send('PUT', 'block'))) this.show(true);
  }

  protected async unblock(): Promise<void> {
    if (!(await this.send('DELETE', 'block'))) return;
    this.show(false);
    this.page.reload();
  }

  /** The button that was pressed is gone, so the keyboard goes on from the title. */
  private show(blocked: boolean): void {
    this.blocked.set(blocked);
    afterNextRender(() => this.element.querySelector('h1')?.focus(), { injector: this.injector });
  }

  private address(): string {
    return `/api/profiles/${encodeURIComponent(this.handle())}`;
  }

  /** Whether it worked. A toast has said it when not, with the page where they choose a handle if they need one. */
  private async send(method: 'PUT' | 'DELETE', what: 'follow' | 'block'): Promise<boolean> {
    if (this.busy()) return false;
    const handle = this.handle();
    this.busy.set(true);
    try {
      await firstValueFrom(this.http.request(method, `${this.address()}/${what}`));
      // Another page may be open by now.
      return handle === this.handle();
    } catch {
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
