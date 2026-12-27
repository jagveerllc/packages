import { Component, DOCUMENT, computed, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { PLATFORM_CONFIG } from '@jagveerllc/platform/config';
import { CopyField } from '@jagveerllc/platform/ui';
import { Workspaces } from './workspaces';

const CLIENTS = [
  { key: 'chatgpt', label: 'ChatGPT' },
  { key: 'claude', label: 'Claude' },
  { key: 'gemini', label: 'Gemini' },
  { key: 'codex', label: 'Codex' },
  { key: 'claude-code', label: 'Claude Code' },
] as const;

/**
 * How to connect an assistant to this app through the person's account. The app's `/connect` page says what an
 * assistant can do here:
 *
 * `<app-connect-page subtitle="…" access="…" permissions="…" example="…" />`. What is inside the element comes after
 * the steps, for a way of connecting that only this app has.
 */
@Component({
  selector: 'app-connect-page',
  imports: [RouterLink, CopyField],
  template: `
    <div class="page">
      <div class="page-header">
        <div>
          <h1 class="page-title" i18n>Connect an assistant</h1>
          <p class="page-subtitle">{{ subtitle() }}</p>
        </div>
      </div>
      @if (mcp) {
        <section
          class="card grid gap-6 p-4 sm:p-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]"
          aria-label="Connection steps"
          i18n-aria-label
          data-testid="connector-setup"
        >
          <div class="min-w-0 space-y-5 text-sm leading-relaxed text-fg-2">
            <nav
              class="segmented grid grid-cols-2 sm:inline-flex"
              aria-label="Assistant"
              i18n-aria-label
            >
              @for (item of clients; track item.key) {
                <a
                  routerLink="."
                  [queryParams]="{ client: item.key }"
                  class="segment h-10 justify-center"
                  [class.segment-active]="client() === item.key"
                  [attr.aria-current]="client() === item.key ? 'page' : null"
                  >{{ item.label }}</a
                >
              }
            </nav>
            <div>
              <h2 class="font-medium text-fg">
                @if (terminal()) {
                  <ng-container i18n>1. Run this command in your terminal</ng-container>
                } @else {
                  <ng-container i18n>1. Copy the server URL</ng-container>
                }
              </h2>
              <app-copy-field
                class="mt-2 block"
                [label]="terminal() ? words.command : words.url"
                [text]="value()"
                testId="connector"
              />
            </div>
            <div>
              <h2 class="font-medium text-fg">
                @if (terminal()) {
                  <ng-container i18n>2. Start signing in</ng-container>
                } @else {
                  <ng-container i18n>2. Add the connection</ng-container>
                }
              </h2>
              @switch (client()) {
                @case ('codex') {
                  <p i18n>
                    If your browser doesn’t open, run <code>codex mcp login {{ id }}</code
                    >.
                  </p>
                }
                @case ('claude-code') {
                  <p i18n>Open Claude Code and use <code>/mcp</code> to sign in.</p>
                }
                @case ('claude') {
                  <p i18n>
                    In Customize → Connectors, choose + Add → Add custom connector. Paste the URL,
                    select OAuth and automatic registration (DCR), then connect.
                  </p>
                  <a
                    class="btn btn-primary mt-3"
                    href="https://claude.ai/customize/connectors"
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="assistant-link"
                    i18n
                    >Open Claude Connectors</a
                  >
                }
                @case ('gemini') {
                  <p i18n>
                    In Customize → Connectors, choose + Custom. Paste the URL, choose Next, read the
                    warning and choose Connect. If Gemini asks again after you sign in, choose
                    Connect once more. Google offers this on the web in English, to adults in the US
                    with a personal account and History turned on.
                  </p>
                  <a
                    class="btn btn-primary mt-3"
                    href="https://gemini.google.com/customize/connectors"
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="assistant-link"
                    i18n
                    >Open Gemini Connectors</a
                  >
                }
                @default {
                  <p i18n>
                    In Plugins, choose + → Add custom MCP server. Enter a name and description,
                    paste the URL and select OAuth. Review the warning and choose Create as a
                    plugin.
                  </p>
                  <a
                    class="btn btn-primary mt-3"
                    href="https://chatgpt.com/plugins"
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="assistant-link"
                    i18n
                    >Open ChatGPT Plugins</a
                  >
                }
              }
              @if (!terminal()) {
                <p class="hint" i18n>Your plan or administrator may limit custom connections.</p>
              }
            </div>
            <div>
              <h2 class="font-medium text-fg" i18n>3. Sign in to your account</h2>
              <p i18n>
                Choose one personal or team workspace and review the permissions there. Your role
                and plan still apply. Switching workspaces here won’t move the connection. Never
                paste a token into a chat.
              </p>
            </div>
          </div>
          <aside
            class="min-w-0 space-y-4 border-t border-line pt-5 text-sm leading-relaxed text-fg-2 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6"
            aria-label="Access"
            i18n-aria-label
          >
            <div>
              <h2 class="font-medium text-fg" i18n>What your assistant can access</h2>
              <p>{{ access() }}</p>
            </div>
            <p>{{ permissions() }}</p>
            <div class="rounded-lg bg-surface-2 p-4">
              <h3 class="eyebrow mb-1" i18n>Try asking</h3>
              <p class="text-fg" i18n>“{{ example() }}”</p>
            </div>
            @if (manage(); as href) {
              <a
                class="link inline-block"
                [href]="href"
                target="_blank"
                rel="noopener noreferrer"
                data-testid="manage-connections"
                i18n
                >Manage or revoke access in your account</a
              >
            }
          </aside>
        </section>
      } @else {
        <p class="notice" i18n>This feature is disabled on this instance.</p>
      }
      <ng-content />
      @if (apiKeys) {
        <p class="mt-4 text-sm text-fg-2" i18n>
          For scripts and clients that use a bearer token, open
          <a class="link" routerLink="/settings/api-keys">API keys</a>.
        </p>
      }
    </div>
  `,
})
export class ConnectPage {
  private readonly config = inject(PLATFORM_CONFIG);
  protected readonly words = { command: $localize`Command`, url: $localize`Server URL` };
  private readonly location = inject(DOCUMENT).location;
  private readonly workspaces = inject(Workspaces);
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap);

  /** What an assistant does with this app, in one sentence. */
  readonly subtitle = input.required<string>();
  /** What it can read in the workspace. */
  readonly access = input.required<string>();
  /** What it can change, and which of that is a separate permission. */
  readonly permissions = input.required<string>();
  /** Something to ask it, without quotation marks. */
  readonly example = input.required<string>();

  protected readonly mcp =
    this.config.customization.features['mcp'] !== false &&
    this.config.customization.features['connectors'] !== false;
  protected readonly clients = CLIENTS;
  protected readonly id = this.config.customization.instance.id;
  protected readonly apiKeys = this.config.customization.features['apiKeys'] !== false;
  protected readonly client = computed(
    () => CLIENTS.find((item) => item.key === this.params()?.get('client'))?.key ?? 'chatgpt'
  );
  protected readonly terminal = computed(
    () => this.client() === 'codex' || this.client() === 'claude-code'
  );
  protected readonly value = computed(() => {
    const url = `${this.location.origin}/mcp`;
    switch (this.client()) {
      case 'codex':
        return `codex mcp add ${this.id} --url ${url}`;
      case 'claude-code':
        return `claude mcp add --transport http ${this.id} ${url}`;
      default:
        return url;
    }
  });
  /** Read again for each client, so that the way back leads to the same one. */
  protected readonly manage = computed(() => {
    this.client();
    const account = this.config.account.account;
    return account
      ? this.workspaces.accountLink(new URL('/account/connections', account).href)
      : null;
  });
}
