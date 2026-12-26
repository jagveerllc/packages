import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ApiKeysPage } from '@jagveerllc/platform/accounts';
import { Workspaces } from '@jagveerllc/platform/shell';
import { StubAuthProvider, provideTestApp, testWorkspace } from '@jagveerllc/platform/testing';

const own = testWorkspace({
  name: 'Personal',
  slug: 'ada',
  entitlements: { features: ['agents'] },
});
const team = testWorkspace({
  name: 'Engines',
  kind: 'Team',
  entitlements: { features: ['agents'] },
});
const key = {
  id: 'k1',
  name: 'Report',
  prefix: 'app_ab12cd',
  scopes: ['read'],
  createdAt: '2026-10-01T00:00:00Z',
  expiresAt: '2100-01-01T00:00:00Z',
  lastUsedAt: null,
  owner: null,
  mine: true,
};

async function open(workspaces = [own, team]) {
  localStorage.clear();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideHttpClient(),
      provideHttpClientTesting(),
      provideTestApp({
        auth: new StubAuthProvider().signIn(),
        config: { account: { upgrade: 'https://accounts.example/upgrade' } },
      }),
    ],
  });
  const all = TestBed.inject(Workspaces);
  all.setWorkspaces(workspaces);
  all.selectHome();
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(ApiKeysPage);
  fixture.componentRef.setInput('permissions', [
    { id: 'read', label: 'Read', description: 'Read items.' },
  ]);
  fixture.componentRef.setInput('example', '/api/workspaces/{slug}/items');
  fixture.componentRef.setInput('feature', 'agents');
  const root = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    // The answers reach the page through promises, which `whenStable` doesn't wait for.
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    fixture.detectChanges();
  };
  fixture.detectChanges();
  return {
    all,
    http,
    root,
    settle,
    field: (id: string) => root.querySelector<HTMLInputElement>(`[data-testid="${id}"]`)!,
  };
}

describe('ApiKeysPage', () => {
  it("lists, makes and revokes keys at the workspace's address", async () => {
    const { http, root, field, settle } = await open();
    const url = '/api/workspaces/ada/api-keys';
    http.expectOne({ method: 'GET', url }).flush({ items: [key] });
    await settle();
    expect(root.textContent).toContain('Report');
    expect(root.textContent).not.toContain('the other members');
    field('api-key-client-http').click();
    await settle();
    expect(field('api-key-example-text').textContent).toContain('/api/workspaces/ada/items');

    field('new-api-key').click();
    await settle();
    field('api-key-name').value = 'Second';
    field('api-key-name').dispatchEvent(new Event('input'));
    field('create-api-key').click();
    const made = http.expectOne({ method: 'POST', url });
    expect(made.request.body).toEqual({ name: 'Second', scopes: ['read'], expiresInDays: 90 });
    made.flush({ secret: 'app_secret', key });
    await settle();
    expect(field('api-key-value').value).toBe('app_secret');
    http.expectOne({ method: 'GET', url }).flush({ items: [key] });
    field('done-api-key').click();
    await settle();

    field('revoke-api-key').click();
    await settle();
    field('confirm').click();
    http.expectOne({ method: 'DELETE', url: `${url}/k1` }).flush(null);
    await settle();
    expect(field('api-key-row')).toBeNull();
  });

  it('shows the keys of the workspace that is chosen, and says that managers see everyone', async () => {
    const { http, root, field, settle, all } = await open();
    http.expectOne('/api/workspaces/ada/api-keys').flush({ items: [key] });
    await settle();
    const picker = field('api-key-workspace');
    expect(picker.value).toBe('ada');
    picker.value = 'engines';
    picker.dispatchEvent(new Event('change'));
    expect(all.current()?.slug).toBe('engines');
    await settle();
    http
      .expectOne('/api/workspaces/engines/api-keys')
      .flush({ items: [{ ...key, name: 'Shared', owner: 'Bo', mine: false }] });
    await settle();
    expect(root.textContent).toContain('Shared');
    expect(root.textContent).toContain('Bo');
    expect(root.textContent).toContain('the other members');
  });

  it('keeps a new key on the page while the list of workspaces is read again', async () => {
    const { http, field, settle, all } = await open();
    http.expectOne('/api/workspaces/ada/api-keys').flush({ items: [] });
    await settle();
    field('new-api-key').click();
    await settle();
    all.setWorkspaces([{ ...own }, { ...team }]);
    await settle();
    expect(field('api-key-name')).not.toBeNull();
    http.expectNone('/api/workspaces/ada/api-keys');
  });

  it('offers the upgrade when the plan has no keys, and still lists them', async () => {
    const free = testWorkspace({ name: 'Personal', slug: 'ada' });
    const { http, root, field, settle } = await open([free]);
    http.expectOne('/api/workspaces/ada/api-keys').flush({ items: [key] });
    await settle();
    expect(field('new-api-key')).toBeNull();
    expect(field('api-key-workspace')).toBeNull();
    expect(root.textContent).toContain("plan doesn't include API keys");
    expect(root.querySelector('a[href^="https://accounts.example/upgrade"]')).not.toBeNull();
    expect(field('revoke-api-key')).not.toBeNull();
  });

  it('leads home without a workspace', async () => {
    const { root } = await open([]);
    expect(root.querySelector('a')?.getAttribute('href')).toBe('/');
  });
});
