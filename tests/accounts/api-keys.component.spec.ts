import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { type ApiKey, type ApiKeySource, ApiKeysComponent } from '@jagveerllc/platform/accounts';
import { provideTestConfig } from '@jagveerllc/platform/testing';

const key: ApiKey = {
  id: 'one',
  name: 'Desktop',
  prefix: 'example_ab12',
  scopes: ['read'],
  createdAt: '2026-10-01T00:00:00Z',
  expiresAt: '2100-10-01T00:00:00Z',
  lastUsedAt: null,
  mine: true,
};
const expired = { ...key, id: 'two', name: 'Old', expiresAt: '2000-01-01T00:00:00Z' };
const source: ApiKeySource = {
  list: async () => [key],
  create: async () => 'only-visible-once',
  revoke: async () => {},
};
const inputs = {
  source,
  holder: 'Team one',
  example: '/api/workspaces/team-one/items',
  permissions: [
    { id: 'read', label: 'Read', description: 'Read items.' },
    { id: 'write', label: 'Write', description: 'Edit items.' },
    { id: 'admin', label: 'Manage', description: 'Change settings.', disabled: true },
  ],
};

async function render(changes: Record<string, unknown> = {}) {
  const fixture = TestBed.createComponent(ApiKeysComponent);
  const root = fixture.nativeElement as HTMLElement;
  const field = (id: string) => root.querySelector<HTMLInputElement>(`[data-testid="${id}"]`)!;
  const update = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const set = async (changes: Record<string, unknown>) => {
    for (const [name, value] of Object.entries(changes)) fixture.componentRef.setInput(name, value);
    await update();
  };
  await set({ ...inputs, ...changes });
  const click = async (id: string) => {
    field(id).click();
    await update();
  };
  const enter = async (id: string, value: string) => {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input'));
    await update();
  };
  const start = async () => {
    await click('new-api-key');
    await enter('api-key-name', '  Morning report  ');
  };
  const escape = async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    await update();
  };
  return { root, field, click, enter, start, update, set, escape };
}

describe('ApiKeysComponent', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideTestConfig()] }));

  it('leaves revocation available when the operator disables new keys', async () => {
    TestBed.configureTestingModule({
      providers: [provideTestConfig({ customization: { features: { apiKeys: false } } })],
    });
    const { field, root } = await render();
    expect(root.textContent).not.toContain('Using a key');
    expect(field('new-api-key')).toBeNull();
    expect(field('replace-api-key')).toBeNull();
    expect(field('revoke-api-key')).not.toBeNull();
  });

  it('shows unavailable keys without losing revocation', async () => {
    const { field, root } = await render({
      source: { ...source, list: async () => [{ ...key, available: false }] },
    });
    expect(root.textContent).toContain('Unavailable');
    expect(field('revoke-api-key')).not.toBeNull();
  });

  it('gives every key the first permission and shows the key once', async () => {
    const create = vi.fn(source.create);
    const { field, root, start, click } = await render({ source: { ...source, create } });
    await start();
    expect(field('api-key-expiry').value).toBe('90');
    expect(field('api-key-permission-read').checked).toBe(true);
    expect(field('api-key-permission-read').disabled).toBe(true);
    expect(field('api-key-permission-write').checked).toBe(false);
    expect(field('api-key-permission-admin').disabled).toBe(true);
    await click('create-api-key');
    expect(create).toHaveBeenCalledWith({
      name: 'Morning report',
      scopes: ['read'],
      expiresInDays: 90,
    });
    expect(field('api-key-value').readOnly).toBe(true);
    expect(field('api-key-value').value).toBe('only-visible-once');
    expect(root.textContent).not.toContain('only-visible-once');
    await click('done-api-key');
    expect(field('api-key-value')).toBeNull();
    await click('new-api-key');
    expect(field('api-key-name').value).toBe('');
  });

  it('checks the name and the expiry, and sends the chosen permissions in the order of the page', async () => {
    const create = vi.fn(source.create);
    const { start, enter, click, field } = await render({
      source: { ...source, create },
      maxDays: 90,
      defaultDays: 30,
    });
    await start();
    expect(field('api-key-expiry').value).toBe('30');
    await enter('api-key-name', '  ');
    await click('create-api-key');
    expect(create).not.toHaveBeenCalled();
    await enter('api-key-name', 'Batch');
    await click('api-key-permission-write');
    await enter('api-key-expiry', 'custom');
    await enter('api-key-days', '91');
    expect(field('api-key-days').validity.rangeOverflow).toBe(true);
    await click('create-api-key');
    expect(create).not.toHaveBeenCalled();
    await enter('api-key-days', '5');
    await click('create-api-key');
    expect(create).toHaveBeenCalledWith({
      name: 'Batch',
      scopes: ['read', 'write'],
      expiresInDays: 5,
    });
  });

  it('keeps the list when no key can be made, and asks before one is revoked', async () => {
    const revoke = vi.fn(source.revoke);
    const list = async () => [{ ...key, owner: 'Taylor', mine: false }, expired];
    const { root, field, click, escape } = await render({
      disabledReason: 'Creation is off.',
      source: { ...source, list, revoke },
    });
    expect(root.textContent).toContain('Creation is off.');
    expect(field('new-api-key')).toBeNull();
    expect(root.textContent).toContain('Taylor');
    expect(root.textContent).toContain('example_ab12…');
    expect(root.textContent).toContain('Expired');
    expect(root.querySelectorAll('[data-testid=revoke-api-key]')).toHaveLength(2);
    await click('revoke-api-key');
    expect(root.querySelector('.dialog-title')?.textContent).toBe('Revoke “Desktop”?');
    expect(document.activeElement?.textContent).toContain('Cancel');
    await escape();
    expect(field('confirm')).toBeNull();
    expect(revoke).not.toHaveBeenCalled();
    await click('revoke-api-key');
    await click('confirm');
    expect(revoke).toHaveBeenCalledExactlyOnceWith('one');
    expect(root.querySelector('[role=status]')?.textContent).toContain('API key revoked');
  });

  it('forgets a new key as soon as the page shows other keys', async () => {
    const { field, root, start, click, set } = await render();
    await start();
    await click('create-api-key');
    await set({ holder: 'Team two', source: { ...source, list: async () => [] } });
    expect(root.textContent).toContain('Team two');
    expect(field('api-key-value')).toBeNull();
    expect(field('api-key-row')).toBeNull();
  });

  it('keeps a new key when only what the page says about the keys changes', async () => {
    const { field, start, click, set } = await render();
    await start();
    await click('create-api-key');
    await set({ holder: 'Renamed', permissions: [...inputs.permissions] });
    expect(field('api-key-value').value).toBe('only-visible-once');
  });

  it('drops a late answer for other keys, and makes one key however often it is asked', async () => {
    let finish!: (key: string) => void;
    const create = vi.fn(() => new Promise<string>((resolve) => (finish = resolve)));
    const { field, click, set, start, update } = await render({ source: { ...source, create } });
    await start();
    await click('create-api-key');
    expect(field('create-api-key').disabled).toBe(true);
    await click('create-api-key');
    expect(create).toHaveBeenCalledOnce();
    await set({ source: { ...source } });
    finish('old-key');
    await update();
    expect(field('api-key-value')).toBeNull();
  });

  it('keeps showing the newest list when an earlier one arrives late', async () => {
    let resolve!: (rows: ApiKey[]) => void;
    const late = () => new Promise<ApiKey[]>((done) => (resolve = done));
    const { set, root, update } = await render({ source: { ...source, list: late } });
    await set({ source: { ...source, list: async () => [{ ...key, name: 'My new key' }] } });
    resolve([key]);
    await update();
    expect(root.textContent).toContain('My new key');
    expect(root.textContent).not.toContain(key.name);
  });

  it('says that it failed without the details of the error, and can be tried again', async () => {
    const create = vi.fn(source.create).mockRejectedValueOnce(new Error('unsafe error detail'));
    const { start, click, root, field } = await render({ source: { ...source, create } });
    await start();
    await click('create-api-key');
    expect(root.textContent).not.toContain('unsafe error detail');
    expect(root.querySelector('[role=alert]')?.textContent).toContain('Something went wrong');
    expect(field('api-key-name').value).toBe('  Morning report  ');
    await click('create-api-key');
    expect(field('api-key-value').value).toBe('only-visible-once');
  });

  it('shows how to use a key with what this instance has turned on', async () => {
    const { set, field } = await render();
    expect(field('api-key-example-text').textContent).toContain('/mcp');
    await set({ example: '' });
    expect(field('api-key-client-http')).toBeNull();
    TestBed.resetTestingModule().configureTestingModule({
      providers: [provideTestConfig({ customization: { features: { mcp: false } } })],
    });
    const without = await render();
    expect(without.field('api-key-client-codex')).toBeNull();
    expect(without.field('api-key-example-text').textContent).toContain(
      `${location.origin}/api/workspaces/team-one/items`
    );
    await without.set({ example: '' });
    expect(without.field('api-key-example-text')).toBeNull();
  });

  it('says how to use a key with common clients, by the name of a variable', async () => {
    const { click, field } = await render();
    const text = async (client: string) => {
      await click('api-key-client-' + client);
      return field('api-key-example-text').textContent;
    };
    const url = location.origin + '/mcp';
    expect(await text('claude-code')).toBe(
      'claude mcp add --transport http example ' +
        url +
        ' --header "Authorization: Bearer $EXAMPLE_API_KEY"'
    );
    expect(await text('codex')).toBe(
      '[mcp_servers.example]\nurl = "' + url + '"\nbearer_token_env_var = "EXAMPLE_API_KEY"'
    );
    expect(JSON.parse(await text('mcp'))).toEqual({
      mcpServers: {
        example: { type: 'http', url, headers: { Authorization: 'Bearer ${EXAMPLE_API_KEY}' } },
      },
    });
    expect(await text('http')).toContain('Bearer $EXAMPLE_API_KEY"');
  });

  it('closes the dialog with a new key by its button alone', async () => {
    const { start, click, field, root, escape } = await render();
    await start();
    await click('create-api-key');
    expect(field('close-dialog')).toBeNull();
    await escape();
    root.querySelector<HTMLElement>('.dialog-backdrop')!.click();
    expect(field('api-key-value')).not.toBeNull();
  });

  it('replaces a key: a new one with the same name and permissions, then the old one is revoked', async () => {
    const create = vi.fn(source.create);
    const revoke = vi.fn(source.revoke);
    const list = async () => [{ ...key, scopes: ['read', 'write', 'admin'] }];
    const { field, root, click } = await render({ source: { list, create, revoke } });
    await click('replace-api-key');
    expect(root.querySelector('.dialog-title')?.textContent).toContain('Replace API key');
    expect(field('api-key-name').value).toBe('Desktop');
    await click('create-api-key');
    // What the person can't give a key any more is left out.
    expect(create.mock.calls[0][0]).toMatchObject({ name: 'Desktop', scopes: ['read', 'write'] });
    expect(root.textContent).toContain('The old key works until you revoke it');
    expect(revoke).not.toHaveBeenCalled();
    await click('done-api-key');
    await click('confirm');
    expect(revoke).toHaveBeenCalledWith('one');
  });

  it("offers no replacement for someone else's key, nor when nothing was created", async () => {
    const { field, click, set, root, escape } = await render();
    await click('replace-api-key');
    await escape();
    expect(root.querySelector('.dialog')).toBeNull();
    await click('new-api-key');
    expect(root.querySelector('.dialog-title')?.textContent).toContain('New API key');
    expect(field('api-key-name').value).toBe('');
    await set({ source: { ...source, list: async () => [{ ...key, mine: false }] } });
    expect(field('replace-api-key')).toBeNull();
  });
});
