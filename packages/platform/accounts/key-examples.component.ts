import { Component, computed, inject, input, signal } from '@angular/core';
import { PLATFORM_CONFIG } from '@jagveerllc/platform/config';
import { CopyField, TabDirective, TabListDirective } from '@jagveerllc/platform/ui';

/** How to use an API key: common MCP clients, and a request with curl. No example ever has a key in it. */
@Component({
  selector: 'app-key-examples',
  imports: [CopyField, TabDirective, TabListDirective],
  host: { class: 'card block min-w-0' },
  template: `
    @let shown = example();
    <div class="tabs" appTabList aria-label="Where you use the key" i18n-aria-label>
      @for (example of examples(); track example.id) {
        <button
          class="tab"
          [class.tab-active]="example.id === shown.id"
          [appTab]="example.id === shown.id"
          controls="key-example"
          [id]="'key-example-' + example.id"
          [attr.data-testid]="'api-key-client-' + example.id"
          (click)="selected.set(example.id)"
        >
          {{ example.client }}
        </button>
      }
    </div>
    <div
      class="mt-4"
      id="key-example"
      role="tabpanel"
      [attr.aria-labelledby]="'key-example-' + shown.id"
    >
      @for (example of [shown]; track example.id) {
        <app-copy-field
          block
          testId="api-key-example"
          [label]="example.place"
          [text]="example.text"
        />
      }
      <p class="hint">
        <ng-container i18n
          >Put your key in the environment variable <code>{{ variable }}</code>, not in a file you
          share.</ng-container
        >
        {{ shown.hint }}
      </p>
    </div>
  `,
})
export class KeyExamples {
  /** Absolute addresses. An empty one leaves its examples out, and one of them is always set. */
  readonly mcpUrl = input.required<string>();
  readonly apiUrl = input.required<string>();

  private readonly app = inject(PLATFORM_CONFIG).customization.instance.id;
  /** Named after the app, because one shell can have the keys of several. */
  protected readonly variable = `${this.app.toUpperCase().replaceAll('-', '_')}_API_KEY`;
  protected readonly examples = computed(() => [
    ...(this.mcpUrl() ? this.clients(this.mcpUrl()) : []),
    ...(this.apiUrl()
      ? [
          {
            id: 'http',
            client: 'HTTP API',
            place: $localize`Terminal`,
            text: `curl -H "Authorization: Bearer $${this.variable}" '${this.apiUrl()}'`,
            hint: '',
          },
        ]
      : []),
  ]);
  protected readonly selected = signal('');
  protected readonly example = computed(
    () => this.examples().find(({ id }) => id === this.selected()) ?? this.examples()[0]
  );

  private clients(url: string) {
    const headers = { Authorization: `Bearer \${${this.variable}}` };
    return [
      {
        id: 'claude-code',
        client: 'Claude Code',
        place: $localize`Terminal`,
        text: `claude mcp add --transport http ${this.app} ${url} --header "Authorization: Bearer $${this.variable}"`,
        hint: $localize`Add --scope user to have it in every project.`,
      },
      {
        id: 'codex',
        client: 'Codex',
        place: '~/.codex/config.toml',
        text: `[mcp_servers.${this.app}]\nurl = "${url}"\nbearer_token_env_var = "${this.variable}"`,
        hint: '',
      },
      {
        id: 'mcp',
        client: $localize`Other MCP clients`,
        place: $localize`Settings file, such as .mcp.json`,
        text: JSON.stringify(
          { mcpServers: { [this.app]: { type: 'http', url, headers } } },
          null,
          2
        ),
        hint: $localize`In a form, choose Streamable HTTP and enter this URL, with your key as the bearer token.`,
      },
    ];
  }
}
