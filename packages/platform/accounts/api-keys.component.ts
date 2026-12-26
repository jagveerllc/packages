import {
  Component,
  DOCUMENT,
  OnDestroy,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { PLATFORM_CONFIG } from '@jagveerllc/platform/config';
import { errorMessage } from '@jagveerllc/platform/http';
import { RegionDatePipe, RegionNumberPipe } from '@jagveerllc/platform/i18n';
import {
  ConfirmDialogComponent,
  CopyField,
  Dialog,
  LoadErrorComponent,
} from '@jagveerllc/platform/ui';
import { KeyExamples } from './key-examples.component';

/** What a key can be allowed to do. Every key has the first of the list. */
export interface ApiKeyPermission {
  id: string;
  label: string;
  description: string;
  /** Not with the person's role, or not in this workspace's plan. */
  disabled?: boolean;
}

/** A key as the server lists it. Never the key itself. */
export interface ApiKey {
  id: string;
  name: string;
  /** How the key starts, to tell keys apart. */
  prefix: string;
  scopes: readonly string[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  /** Whose key it is, for someone who sees everyone's. */
  owner?: string | null;
  /** The reader's own: they can put a new one in its place. */
  mine: boolean;
  /** False if the owner's current permissions no longer allow this key. */
  available?: boolean;
}

export interface ApiKeyDraft {
  name: string;
  scopes: string[];
  expiresInDays: number;
}

/** The server's side of one list of keys. Another object means other keys: what the page showed is forgotten. */
export interface ApiKeySource {
  list: () => Promise<readonly ApiKey[]>;
  /** Answers the new key, which is shown once and never again. */
  create: (draft: ApiKeyDraft) => Promise<string>;
  revoke: (id: string) => Promise<unknown>;
}

/**
 * A list of API keys, and making and revoking them. The page every app has is `<app-api-keys-page>`, which is made of
 * this. Use this one only for keys of something else, such as an agent. An element with `keyContext` stands above the
 * list, and one with `keyHelp` below the examples.
 */
@Component({
  selector: 'app-api-keys',
  imports: [
    ConfirmDialogComponent,
    CopyField,
    Dialog,
    KeyExamples,
    LoadErrorComponent,
    RegionDatePipe,
    RegionNumberPipe,
  ],
  host: { class: 'block min-w-0' },
  template: `
    <div class="page page-narrow" data-testid="api-keys">
      <div class="page-header">
        <div class="min-w-0 flex-1 basis-28">
          <h1 class="page-title" i18n>API keys</h1>
          <p class="page-subtitle line-clamp-2 wrap-anywhere">{{ holder() }}</p>
        </div>
        @if (enabled && !disabledReason()) {
          <button
            type="button"
            class="btn btn-primary min-h-11"
            (click)="start()"
            data-testid="new-api-key"
          >
            <svg
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="M8 2v12M2 8h12" />
            </svg>
            <ng-container i18n>New API key</ng-container>
          </button>
        }
      </div>
      <ng-content select="[keyContext]" />
      @if (!enabled) {
        <p class="notice notice-info mb-4" i18n>
          API keys are disabled. You can still revoke existing keys.
        </p>
      } @else if (disabledReason(); as reason) {
        <p class="notice notice-info mb-4">{{ reason }}</p>
      }
      @if (message()) {
        <p role="status" class="notice notice-success mb-4">{{ message() }}</p>
      }
      @if (listError(); as error) {
        <app-load-error
          class="mb-4"
          compact
          message="Could not load the API keys."
          i18n-message
          [detail]="error"
          (retry)="load()"
        />
      }
      @if (keys(); as list) {
        @if (list.length) {
          <ul class="card-flush divide-y divide-line" aria-label="API keys" i18n-aria-label>
            @for (key of list; track key.id) {
              @let expired = isExpired(key);
              <li
                class="flex flex-wrap items-start gap-x-4 gap-y-3 p-4 sm:p-5"
                data-testid="api-key-row"
              >
                <div class="min-w-0 flex-1 basis-44 wrap-anywhere">
                  <div class="flex flex-wrap items-center gap-2">
                    <h2 class="card-title">{{ key.name }}</h2>
                    @if (expired) {
                      <span class="badge badge-warning" i18n>Expired</span>
                    } @else if (key.available === false) {
                      <span class="badge badge-warning" i18n>Unavailable</span>
                    } @else {
                      <span class="badge badge-success" i18n>Active</span>
                    }
                  </div>
                  <div class="mt-1 flex flex-wrap gap-x-3 text-xs text-fg-3">
                    <code>{{ key.prefix }}…</code>
                    @if (key.owner) {
                      <span>{{ key.owner }}</span>
                    }
                  </div>
                  <p class="mt-2 text-sm text-fg-2">{{ labels(key) }}</p>
                  <div class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-3">
                    <span i18n>Created {{ key.createdAt | regionDate }}</span>
                    @if (key.lastUsedAt) {
                      <span i18n>Last used {{ key.lastUsedAt | regionDate }}</span>
                    } @else {
                      <span i18n>Never used</span>
                    }
                    @if (expired) {
                      <span i18n>Expired {{ key.expiresAt | regionDate }}</span>
                    } @else {
                      <span i18n>Expires {{ key.expiresAt | regionDate }}</span>
                    }
                  </div>
                </div>
                <div class="flex flex-wrap gap-x-4 gap-y-3 empty:hidden">
                  @if (key.mine && enabled && !disabledReason()) {
                    <button
                      type="button"
                      class="btn btn-ghost min-h-11"
                      [attr.aria-label]="replaceLabel(key)"
                      (click)="start(key)"
                      data-testid="replace-api-key"
                      i18n
                    >
                      Replace
                    </button>
                  }
                  <button
                    type="button"
                    class="btn btn-danger-subtle min-h-11"
                    [attr.aria-label]="revokeLabel(key)"
                    (click)="askRevoke(key)"
                    data-testid="revoke-api-key"
                    i18n
                  >
                    Revoke
                  </button>
                </div>
              </li>
            }
          </ul>
        } @else {
          <div class="panel empty-state py-9">
            <div class="empty-icon border-accent-line bg-accent-soft text-accent-fg">
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.65"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M13.4 14.4a6.5 6.5 0 1 0-3.8-3.8L2 18.2V22h4v-3h3v-2h1.8z" />
                <circle cx="16.8" cy="7.2" r="1.25" />
              </svg>
            </div>
            <h2 class="empty-title" i18n>No API keys yet</h2>
            <p class="empty-text" i18n>
              Give each script or MCP client its own key so you can revoke access to one without
              interrupting the others.
            </p>
          </div>
        }
      } @else if (!listError()) {
        <p role="status" class="text-sm text-fg-2" i18n>Loading API keys…</p>
      }
      @if (enabled && (mcp || api())) {
        <section class="section">
          <h2 class="section-title" i18n>Using a key</h2>
          <p class="mt-1 max-w-2xl text-sm text-fg-2">
            @if (description(); as text) {
              {{ text }}
            } @else {
              <ng-container i18n
                >A key acts as you. It can only use the permissions you choose and the access you
                still have.</ng-container
              >
            }
          </p>
          <app-key-examples class="mt-4" [mcpUrl]="mcp" [apiUrl]="api()" />
        </section>
      }
      <ng-content select="[keyHelp]" />
    </div>
    @if (creating()) {
      <app-dialog
        [heading]="replacing() ? words.replace : words.create"
        [detail]="holder()"
        [busy]="busy()"
        testId="api-key-form"
        (closed)="close()"
      >
        <form class="contents" (submit)="$event.preventDefault(); create()">
          <div class="dialog-body space-y-5">
            <div class="grid gap-4 sm:grid-cols-[1fr_9rem]">
              <div>
                <label class="label" for="api-key-name" i18n>Name</label>
                <input
                  type="text"
                  class="input h-11 max-sm:text-base"
                  id="api-key-name"
                  autocomplete="off"
                  placeholder="Weekly report"
                  i18n-placeholder
                  autofocus
                  required
                  maxlength="80"
                  [disabled]="busy()"
                  [value]="name()"
                  (input)="name.set($any($event.target).value)"
                  data-testid="api-key-name"
                />
              </div>
              <div>
                <label class="label" for="api-key-expiry" i18n>Expires in</label>
                <select
                  id="api-key-expiry"
                  class="select h-11 max-sm:text-base"
                  [disabled]="busy()"
                  (change)="expiry.set($any($event.target).value)"
                  data-testid="api-key-expiry"
                >
                  @for (days of options(); track days) {
                    <option [value]="days" [selected]="expiry() === '' + days">
                      {{ days | regionNumber: inDays }}
                    </option>
                  }
                  <option value="custom" [selected]="expiry() === 'custom'" i18n>Custom</option>
                </select>
              </div>
              @if (expiry() === 'custom') {
                <div>
                  <label class="label" for="api-key-days" i18n>Days (1–{{ maxDays() }})</label>
                  <input
                    id="api-key-days"
                    type="number"
                    class="input h-11 max-sm:text-base"
                    required
                    min="1"
                    [max]="maxDays()"
                    step="1"
                    inputmode="numeric"
                    [value]="customDays()"
                    (input)="customDays.set($any($event.target).value)"
                    [disabled]="busy()"
                    data-testid="api-key-days"
                  />
                </div>
              }
            </div>
            <fieldset>
              <legend class="label" i18n>Permissions</legend>
              <div class="divide-y divide-line rounded-xl border border-line bg-surface-2">
                @for (permission of permissions(); track permission.id) {
                  <label
                    class="flex cursor-pointer items-start gap-3 px-3 py-3 has-disabled:cursor-default hover:has-enabled:bg-surface-3"
                  >
                    <input
                      class="checkbox mt-0.5"
                      type="checkbox"
                      [disabled]="busy() || permission.disabled || $first"
                      [checked]="selection().includes(permission.id)"
                      (change)="toggle(permission)"
                      [attr.data-testid]="'api-key-permission-' + permission.id"
                    />
                    <span class="min-w-0">
                      <span class="block text-sm font-medium"
                        >{{ permission.label }}
                        @if ($first) {
                          <span class="ml-1 text-xs text-fg-3" i18n>Required</span>
                        } @else if (permission.disabled) {
                          <span class="ml-1 text-xs text-fg-3" i18n>Unavailable</span>
                        }
                      </span>
                      <span class="mt-0.5 block text-[13px] leading-5 text-fg-2">{{
                        permission.description
                      }}</span>
                    </span>
                  </label>
                }
              </div>
            </fieldset>
          </div>
          @if (actionError()) {
            <p role="alert" class="px-5 pb-3 text-sm text-danger-fg">{{ actionError() }}</p>
          }
          <div class="dialog-footer">
            <button
              type="button"
              class="btn btn-ghost min-h-11"
              [disabled]="busy()"
              (click)="close()"
              i18n
            >
              Cancel
            </button>
            <button
              type="submit"
              class="btn btn-primary min-h-11"
              [disabled]="busy()"
              data-testid="create-api-key"
            >
              @if (busy()) {
                <ng-container i18n>Creating…</ng-container>
              } @else {
                <ng-container i18n>Create API key</ng-container>
              }
            </button>
          </div>
        </form>
      </app-dialog>
    }
    @if (secret(); as value) {
      <!-- Only its button closes it: nobody sees the key again. -->
      <app-dialog
        heading="Save your API key"
        i18n-heading
        [closable]="false"
        testId="api-key-created"
        (closed)="close()"
      >
        <div class="dialog-body space-y-5">
          <p class="text-sm text-fg-2 wrap-anywhere">
            <ng-container i18n
              >This is the only time you can see the key for
              <strong class="text-fg">{{ name().trim() }}</strong>. Save it in a password manager or
              secret store.</ng-container
            >
            @if (replacing()) {
              <ng-container i18n
                >Put it where the old key was. The old key works until you revoke it, which is
                next.</ng-container
              >
            }
          </p>
          <app-copy-field [label]="words.key" [text]="value" testId="api-key" />
        </div>
        <div class="dialog-footer">
          <button
            type="button"
            class="btn btn-primary min-h-11"
            (click)="close()"
            data-testid="done-api-key"
            i18n
          >
            Done
          </button>
        </div>
      </app-dialog>
    }
    @if (revoking(); as key) {
      <app-confirm-dialog
        [title]="revokeTitle(key)"
        message="Any script or MCP client using this key will lose access. You can’t undo this."
        i18n-message
        confirmLabel="Revoke key"
        i18n-confirmLabel
        [busy]="busy()"
        [error]="actionError()"
        (confirmed)="revoke()"
        (cancelled)="close()"
      />
    }
  `,
})
export class ApiKeysComponent implements OnDestroy {
  readonly source = input.required<ApiKeySource>();
  /** Whose keys these are: the workspace, or the agent. */
  readonly holder = input.required<string>();
  readonly permissions = input.required<readonly ApiKeyPermission[]>();
  /** What a key acts as and can reach. Default: as the person. */
  readonly description = input<string>();
  /** Why nobody can make a key now. The keys that are there can still be revoked. */
  readonly disabledReason = input<string>();
  /** The path of a GET request to show as an example. Without it, there is none. */
  readonly example = input('');
  readonly maxDays = input(365);
  readonly defaultDays = input(90);

  private readonly document = inject(DOCUMENT);
  private readonly features = inject(PLATFORM_CONFIG).customization.features;
  protected readonly enabled = this.features['apiKeys'] !== false;
  protected readonly inDays = { style: 'unit', unit: 'day', unitDisplay: 'long' } as const;
  protected readonly words = {
    create: $localize`New API key`,
    replace: $localize`Replace API key`,
    key: $localize`API key`,
  };
  protected readonly keys = signal<readonly ApiKey[] | null>(null);
  protected readonly listError = signal('');
  protected readonly actionError = signal('');
  protected readonly message = signal('');
  protected readonly busy = signal(false);
  protected readonly creating = signal(false);
  protected readonly revoking = signal<ApiKey | null>(null);
  /** The key that the new one takes the place of. */
  protected readonly replacing = signal<ApiKey | null>(null);
  protected readonly name = signal('');
  protected readonly selection = signal<readonly string[]>([]);
  protected readonly expiry = signal('');
  protected readonly customDays = signal('');
  protected readonly secret = signal('');
  protected readonly options = computed(() =>
    [...new Set([7, 30, 90, 180, 365, this.maxDays(), this.defaultDays()])]
      .filter((days) => days <= this.maxDays())
      .sort((a, b) => a - b)
  );
  protected readonly mcp = this.features['mcp'] === false ? '' : this.address('/mcp');
  protected readonly api = computed(() => this.example() && this.address(this.example()));
  /** Which keys and which request an answer is for. A late one is dropped. */
  private context = 0;
  private request = 0;

  constructor() {
    effect(() => {
      this.source();
      untracked(() => {
        this.context++;
        this.busy.set(false);
        this.reset();
        this.message.set('');
        this.keys.set(null);
        void this.load();
      });
    });
  }

  ngOnDestroy() {
    this.context++;
    this.secret.set('');
  }

  private address(path: string) {
    return new URL(path, this.document.location.origin).href;
  }

  protected async load() {
    const { context } = this;
    const request = ++this.request;
    this.listError.set('');
    try {
      const list = await this.source().list();
      if (context === this.context && request === this.request) this.keys.set(list);
    } catch (error) {
      if (context === this.context && request === this.request)
        this.listError.set(errorMessage(error));
    }
  }

  protected labels(key: ApiKey) {
    return key.scopes
      .map((id) => this.permissions().find((p) => p.id === id)?.label ?? id)
      .join(' · ');
  }

  /** Angular sets a translated attribute with a value in it as a property, which no aria-label is. */
  protected replaceLabel(key: ApiKey) {
    return $localize`Replace ${key.name}:key:`;
  }

  protected revokeLabel(key: ApiKey) {
    return $localize`Revoke ${key.name}:key:`;
  }

  protected revokeTitle(key: ApiKey) {
    return $localize`Revoke “${key.name}:key:”?`;
  }

  protected isExpired(key: ApiKey) {
    return Date.parse(key.expiresAt) <= Date.now();
  }

  protected start(replaced: ApiKey | null = null) {
    if (this.busy()) return;
    this.reset();
    this.message.set('');
    this.replacing.set(replaced);
    this.name.set(replaced?.name ?? '');
    this.selection.set(
      this.permissions()
        .filter((p, i) => i === 0 || (!p.disabled && replaced?.scopes.includes(p.id)))
        .map((p) => p.id)
    );
    this.expiry.set(String(Math.min(this.defaultDays(), this.maxDays())));
    this.customDays.set('');
    this.creating.set(true);
  }

  protected toggle(permission: ApiKeyPermission) {
    this.selection.update((ids) =>
      ids.includes(permission.id)
        ? ids.filter((id) => id !== permission.id)
        : [...ids, permission.id]
    );
  }

  protected askRevoke(key: ApiKey) {
    this.message.set('');
    this.revoking.set(key);
  }

  protected close() {
    if (this.busy()) return;
    const replaced = this.secret() ? this.replacing() : null;
    this.reset();
    if (replaced) this.askRevoke(replaced);
  }

  private reset() {
    this.secret.set('');
    this.name.set('');
    this.creating.set(false);
    this.revoking.set(null);
    this.replacing.set(null);
    this.actionError.set('');
  }

  protected async create() {
    if (this.busy()) return;
    this.actionError.set('');
    const name = this.name().trim();
    const expiresInDays = Number(this.expiry() === 'custom' ? this.customDays() : this.expiry());
    if (!name) return this.actionError.set($localize`Enter a name for this key.`);
    if (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > this.maxDays())
      return this.actionError.set($localize`Choose a valid expiry.`);
    // In the order of the page, whatever was chosen first.
    const scopes = this.permissions()
      .map((p) => p.id)
      .filter((id) => this.selection().includes(id));
    await this.run(this.source().create({ name, scopes, expiresInDays }), (secret) => {
      this.creating.set(false);
      this.secret.set(secret);
    });
  }

  protected async revoke() {
    const key = this.revoking();
    if (!key || this.busy()) return;
    this.actionError.set('');
    await this.run(this.source().revoke(key.id), () => {
      this.revoking.set(null);
      this.message.set($localize`API key revoked.`);
      this.keys.update((keys) => keys?.filter((k) => k.id !== key.id) ?? null);
    });
  }

  /** What is changed is dropped when the page shows other keys by the time the server answers. */
  private async run<T>(action: Promise<T>, done: (answer: T) => void) {
    const { context } = this;
    this.busy.set(true);
    try {
      const answer = await action;
      if (context !== this.context) return;
      done(answer);
      void this.load();
    } catch (error) {
      if (context === this.context) this.actionError.set(errorMessage(error));
    } finally {
      if (context === this.context) this.busy.set(false);
    }
  }
}
