import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { workspaceSettingsPages } from '@jagveerllc/platform/settings';
import { WorkspaceSwitcher, Workspaces } from '@jagveerllc/platform/shell';
import { provideTestApp, testWorkspace } from '@jagveerllc/platform/testing';

@Component({ template: '' })
class Page {}

const team = (name: string, slug: string) => testWorkspace({ name, slug, kind: 'Team' });

async function render(list = [team('Old', 'old'), team('New', 'new')]) {
  TestBed.configureTestingModule({
    providers: [
      provideTestApp(),
      provideRouter([
        { path: 'settings', component: Page },
        {
          path: 'w/:slug',
          children: [
            { path: '', pathMatch: 'full', component: Page },
            workspaceSettingsPages([
              { path: 'settings/export', title: 'Export', component: Page },
              { path: 'settings/exports/:id', title: 'Export', component: Page },
            ]),
            { path: 'members', component: Page },
            { path: 'items/:id', component: Page },
          ],
        },
      ]),
    ],
  });
  const workspaces = TestBed.inject(Workspaces);
  workspaces.setWorkspaces(list);
  workspaces.select(list[0].slug);
  const fixture = TestBed.createComponent(WorkspaceSwitcher);
  const root = fixture.nativeElement as HTMLElement;
  const find = (id: string) => root.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const open = async () => {
    await fixture.whenStable();
    find('workspace-switcher')!.click();
    await fixture.whenStable();
  };
  return { fixture, root, find, open, router: TestBed.inject(Router) };
}

describe('WorkspaceSwitcher', () => {
  it.each([
    ['/w/old/settings;id=old?delete=old', '/w/new/settings'],
    ['/w/old/settings/export', '/w/new/settings/export'],
    ['/w/old/settings/exports/7', '/w/new'],
    ['/w/old/members?invite=old#people', '/w/new'],
    ['/w/old/items/settings?edit=1', '/w/new'],
    ['/settings', '/w/new'],
  ])('switches from %s to %s without carrying state', async (source, expected) => {
    const { open, find, router } = await render();
    await router.navigateByUrl(source, { state: { workspace: 'old' } });
    await open();
    const navigate = vi.spyOn(router, 'navigate');
    find('switch-new')!.click();
    await navigate.mock.results[0].value;
    expect(router.url).toBe(expected);
    expect(router.lastSuccessfulNavigation()?.extras.state).toBeUndefined();
  });

  it('shows the address of teams with the same name only', async () => {
    const { open, find } = await render([
      team('Acme', 'acme'),
      team('acme ', 'acme-2'),
      team('Other', 'other'),
    ]);
    await open();
    expect(find('switch-acme')!.textContent).toContain('· acme');
    expect(find('switch-acme-2')!.textContent).toContain('· acme-2');
    expect(find('switch-other')!.textContent).not.toContain('· other');
    expect(find('switch-acme')!.getAttribute('aria-current')).toBe('true');
  });

  it('creates teams in the account center', async () => {
    const { open, find } = await render();
    await open();
    expect(find('create-team')!.getAttribute('href')).toContain(
      'https://account.example.com/teams/new?product=example'
    );
  });
});
