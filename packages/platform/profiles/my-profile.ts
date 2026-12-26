import { HttpClient } from '@angular/common/http';
import {
  DOCUMENT,
  type EnvironmentProviders,
  Injectable,
  computed,
  effect,
  inject,
  makeEnvironmentProviders,
  provideEnvironmentInitializer,
  signal,
  untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '@jagveerllc/platform/auth';
import { inlineErrors } from '@jagveerllc/platform/http';
import { SIGNED_IN_PROFILE, Workspaces } from '@jagveerllc/platform/shell';
import { type ProfileSummary, pictureUrl } from './profile';

/** `GET /api/profiles/me`. */
interface Answer {
  needsHandle: boolean;
  profile: ProfileSummary | null;
}

/**
 * The signed-in person's own profile. Someone who has no handle yet goes to Accounts to choose one, and comes back to
 * the page they were opening.
 */
@Injectable({ providedIn: 'root' })
export class MyProfile {
  private readonly auth = inject(AuthService);
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly workspaces = inject(Workspaces);
  private readonly document = inject(DOCUMENT);
  private readonly answer = signal<{ sub: string; profile: ProfileSummary } | null>(null);

  /** Null for a visitor, and until the server has answered. */
  readonly profile = computed(() => {
    const answer = this.answer();
    return answer && answer.sub === this.auth.userId() ? answer.profile : null;
  });

  constructor() {
    effect((onCleanup) => {
      const sub = this.auth.userId();
      // Not while they sign in or a page opens: they come back to the address that is open now. When there is no answer, or
      // the server doesn't know them yet, the next page asks again.
      if (!sub || this.workspaces.status() !== 'ready' || this.router.currentNavigation()) return;
      if (untracked(this.answer)?.sub === sub) return;
      const request = this.http.get<Answer>('/api/profiles/me', inlineErrors()).subscribe({
        next: ({ needsHandle, profile }) => {
          const page = needsHandle ? this.workspaces.accountUrl('welcome') : null;
          if (page) this.leave(page);
          else if (profile) this.answer.set({ sub, profile });
        },
        error: () => undefined,
      });
      onCleanup(() => request.unsubscribe());
    });
  }

  /** Back doesn't lead to a page that would send them away again. */
  private leave(url: string): void {
    this.document.location.replace(url);
  }
}

/**
 * For an app whose work others can see, among the `providers` of `startApp()`: everyone who signs in has a handle, and
 * the menu shows their profile. Needs `MapProfiles()` on the server and a page at `/u/:handle`.
 */
export function provideProfiles(): EnvironmentProviders {
  return makeEnvironmentProviders([
    {
      provide: SIGNED_IN_PROFILE,
      useFactory: () => {
        const { profile } = inject(MyProfile);
        return computed(() => {
          const mine = profile();
          return mine && { ...mine, picture: pictureUrl(mine.picture) };
        });
      },
    },
    provideEnvironmentInitializer(() => void inject(MyProfile)),
  ]);
}
