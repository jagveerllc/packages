import { HttpClient } from '@angular/common/http';
import { DOCUMENT, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService, signInReturnUrl } from '@jagveerllc/platform/auth';
import { type AccountPage, PLATFORM_CONFIG } from '@jagveerllc/platform/config';
import { asProblem, inlineErrors } from '@jagveerllc/platform/http';
import { firstValueFrom } from 'rxjs';
import { type AdmissionNotice, admissionNotice } from './admission-notice';

export type WorkspaceRole = 'Owner' | 'Admin' | 'Member' | 'Viewer';

/** What a role is called on the page. */
export function roleName(role: WorkspaceRole): string {
  return {
    Owner: $localize`Owner`,
    Admin: $localize`Admin`,
    Member: $localize`Member`,
    Viewer: $localize`Viewer`,
  }[role];
}

/** What every app's `GET /api/workspaces` answers for one workspace. An app may add fields of its own. */
export interface Workspace {
  id: string;
  /** Accounts' ID of it. */
  externalId: string;
  slug: string;
  name: string;
  kind: 'Personal' | 'Team';
  role: WorkspaceRole;
  entitlements: {
    tier: string;
    features: readonly string[];
    /** The most the plan allows of each thing. Null is unlimited. */
    limits: Readonly<Record<string, number | null>>;
    /** Whether the plan includes this app. */
    included: boolean;
  };
}

/** `not-ready`: a new account whose workspaces aren't in the access token yet. */
export type WorkspacesStatus = 'idle' | 'loading' | 'ready' | 'not-ready' | 'error';

const RANK: Record<WorkspaceRole, number> = { Owner: 0, Admin: 1, Member: 2, Viewer: 3 };

/**
 * The signed-in person's workspaces and the current one. What the role allows and the plan includes is asked here,
 * and the server decides again. An app with questions of its own extends it, and names its class in `startApp()`:
 *
 * `export class WorkspaceService extends Workspaces { readonly canPublish = computed(() => this.hasFeature('publish')); }`
 */
@Injectable({ providedIn: 'root' })
export class Workspaces<T extends Workspace = Workspace> {
  /** The page that opens a workspace, or says why there is none. */
  readonly home: string = '/';

  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly config = inject(PLATFORM_CONFIG);

  private readonly list = signal<readonly T[]>([]);
  private readonly slug = signal<string | null>(null);
  private readonly state = signal<WorkspacesStatus>('idle');
  private readonly notice = signal<AdmissionNotice | null>(null);
  /** Whose list it is. Another person's list is never shown, not even for a moment. */
  private readonly owner = signal<string | null>(null);
  private readonly active = computed(() => this.owner() === this.auth.userId());
  private revision = 0;
  private request: Promise<void> | null = null;

  /** Personal first, then teams by name. */
  readonly workspaces = computed(() => (this.active() ? this.list() : []));
  readonly status = computed<WorkspacesStatus>(() => (this.active() ? this.state() : 'idle'));
  /** Why this instance doesn't let the person in, when `status` is `error` for that reason. */
  readonly admission = computed(() => (this.active() ? this.notice() : null));
  readonly current = computed(() => this.workspaces().find((w) => w.slug === this.slug()) ?? null);

  readonly role = computed(() => this.current()?.role ?? null);
  /** May create, change and delete content: everyone but Viewers. */
  readonly canEdit = computed(() => this.hasRole('Member'));
  /** Owners and Admins. */
  readonly canManage = computed(() => this.hasRole('Admin'));
  readonly isOwner = computed(() => this.hasRole('Owner'));
  /** Whether the current workspace's plan includes this app. */
  readonly included = computed(() => this.current()?.entitlements.included ?? true);

  /** Whether the person has this role in the current workspace, or one that may do more. */
  hasRole(role: WorkspaceRole): boolean {
    const mine = this.role();
    return mine !== null && RANK[mine] <= RANK[role];
  }

  byId(id: string): T | null {
    return this.workspaces().find((w) => w.id === id) ?? null;
  }

  /** Whether the current workspace's plan has `feature`. */
  hasFeature(feature: string): boolean {
    const plan = this.current()?.entitlements;
    return !!plan?.included && plan.features.includes(feature);
  }

  /** The most the current workspace's plan allows. Null is unlimited; what the plan doesn't name is 0. */
  limit(name: string): number | null {
    const limit = this.current()?.entitlements.limits[name];
    return limit === undefined ? 0 : limit;
  }

  /** Loads the list once. A failed request is sent again by the next caller. */
  ensureLoaded(): Promise<void> {
    if (this.active() && this.request) return this.request;
    if (this.status() === 'ready' || this.status() === 'not-ready') return Promise.resolve();
    return this.reload();
  }

  reload(): Promise<void> {
    const revision = this.begin();
    this.state.set('loading');
    const request = this.load(revision).finally(() => {
      if (revision === this.revision) this.request = null;
    });
    this.request = request;
    return request;
  }

  /** Sets the list without a request, for a caller that already has the server's answer. */
  setWorkspaces(list: readonly T[]): void {
    this.begin();
    this.list.set(list);
    this.state.set('ready');
  }

  /** Forgets the list, and drops what is still on its way. */
  clear(): void {
    this.begin();
    this.slug.set(null);
    this.list.set([]);
    this.state.set('idle');
  }

  /** Makes `slug` the current workspace and remembers it for next time. False when the person isn't a member. */
  select(slug: string): boolean {
    if (!this.workspaces().some((w) => w.slug === slug)) return false;
    this.slug.set(slug);
    this.storage((storage, key) => storage.setItem(key, slug));
    return true;
  }

  /** The workspace {@link home} opens becomes the current one, on pages that belong to none. */
  selectHome(): void {
    if (!this.current()) this.slug.set(this.homeSlug());
  }

  /** The last workspace used, else the personal one, else the first. */
  homeSlug(): string | null {
    const list = this.workspaces();
    const last = this.storage((storage, key) => storage.getItem(key));
    const found =
      list.find((w) => w.slug === last) ?? list.find((w) => w.kind === 'Personal') ?? list[0];
    return found?.slug ?? null;
  }

  /**
   * Where {@link home} leads once the workspaces are there: to the page that sent the person home to wait, else to
   * {@link homeSlug}. Null when there is none.
   */
  destination(returnUrl: string | null): string | null {
    const asked = signInReturnUrl(returnUrl);
    if (asked !== '/' && asked.split(/[?#;]/, 1)[0] !== this.home) return asked;
    const slug = this.homeSlug();
    return slug === null ? null : `/w/${slug}`;
  }

  /** The address that one of the person's workspaces has now, for one it had before its handle changed. */
  async findAddress(former: string): Promise<string | null> {
    const url = `/api/workspaces/${encodeURIComponent(former)}/address`;
    const answer = this.http.get<{ slug: string }>(url, inlineErrors());
    return firstValueFrom(answer).then(
      ({ slug }) => slug,
      () => null
    );
  }

  /**
   * The access token has no workspaces yet. {@link waitUntilReady} asks for a new one. While the list is on its way or
   * waited for, this says nothing new: other requests of a new account are refused too, and must not end the wait.
   */
  markNotReady(): void {
    if (this.status() === 'loading' || this.status() === 'not-ready') return;
    this.begin();
    this.list.set([]);
    this.state.set('not-ready');
  }

  /** Renews the access token until it has the new account's workspaces. False when that took too long or the person left. */
  async waitUntilReady(intervalMs = 3000, timeoutMs = 30_000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    const person = this.auth.userId();
    const page = this.navigation();
    let revision = this.revision;
    const left = () =>
      revision !== this.revision || person !== this.auth.userId() || page !== this.navigation();
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
      if (left()) return false;
      await this.auth.refreshToken();
      if (left()) return false;
      const request = this.reload();
      revision = this.revision;
      await request;
      if (left()) return false;
      if (this.status() !== 'not-ready') return this.status() === 'ready';
    }
    return false;
  }

  /** A page of the account center for the current workspace, with the way back. */
  accountUrl(page: AccountPage): string | null {
    const url = this.config.account[page];
    return url ? this.accountLink(url) : null;
  }

  /**
   * An address of the account center with the current workspace and the way back. The way back ends before a `#`: what comes
   * after it can be the key of a private link, and a browser sends that to no server.
   */
  accountLink(url: string): string | null {
    if (!URL.canParse(url)) return null;
    const link = new URL(url);
    if (!/^https?:$/.test(link.protocol)) return null;
    link.searchParams.set('product', this.config.customization.instance.id);
    link.searchParams.set('return', this.document.location.href.split('#', 1)[0]);
    const workspace = this.current()?.externalId;
    if (workspace) link.searchParams.set('workspace', workspace);
    return link.href;
  }

  /** Every change starts here, so that an answer for an earlier one is dropped. */
  private begin(): number {
    if (!this.active()) {
      this.slug.set(null);
      this.list.set([]);
    }
    this.owner.set(this.auth.userId());
    this.notice.set(null);
    this.request = null;
    return ++this.revision;
  }

  private async load(revision: number): Promise<void> {
    const dropped = () => revision !== this.revision || !this.active();
    try {
      const list = await firstValueFrom(this.http.get<T[]>('/api/workspaces'));
      if (dropped()) return;
      this.list.set(list);
      this.state.set('ready');
    } catch (error) {
      if (dropped()) return;
      this.list.set([]);
      if (asProblem(error)?.type === 'account-not-ready') {
        this.state.set('not-ready');
        return;
      }
      this.notice.set(admissionNotice(error));
      this.state.set('error');
    }
  }

  private navigation(): number | undefined {
    return (this.router.currentNavigation() ?? this.router.lastSuccessfulNavigation())?.id;
  }

  /** The browser's note of the last workspace. Storage can be unavailable: remembering is a convenience. */
  private storage<R>(use: (storage: Storage, key: string) => R): R | null {
    const person = this.auth.userId();
    const storage = this.document.defaultView;
    try {
      return person && storage
        ? use(
            storage.localStorage,
            `${this.config.customization.instance.id}.lastWorkspace:${person}`
          )
        : null;
    } catch {
      return null;
    }
  }
}

/**
 * For an app's main layout: loads the person's workspaces, and keeps one current on pages that belong to none, so the
 * bar has its switcher and links everywhere. Call it in the layout's constructor. `AppShell` does it itself.
 */
export function keepWorkspace(): void {
  const auth = inject(AuthService);
  const workspaces = inject(Workspaces);
  const router = inject(Router);
  effect(() => {
    if (auth.loading() || !auth.isAuthenticated()) return;
    const status = workspaces.status();
    // While a navigation runs, its guard may be about to choose another one.
    const choose = status === 'ready' && !workspaces.current() && !router.currentNavigation();
    untracked(() => {
      if (status === 'idle') void workspaces.ensureLoaded();
      else if (choose) workspaces.selectHome();
    });
  });
}
