import { TestBed } from '@angular/core/testing';
import { parseCustomization } from '@jagveerllc/platform/config';
import { configureRegion } from '@jagveerllc/platform/i18n';
import { InstanceFooter } from '@jagveerllc/platform/shell';
import { StubAuthProvider, provideTestApp } from '@jagveerllc/platform/testing';

async function render(settings: object = {}, auth = new StubAuthProvider()) {
  const customization = parseCustomization({
    version: 1,
    instance: { id: 'poetry', productId: 'ayrport' },
    ...settings,
  });
  configureRegion(customization, document);
  TestBed.configureTestingModule({
    providers: [provideTestApp({ auth, config: { customization } })],
  });
  const fixture = TestBed.createComponent(InstanceFooter);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const links = () =>
    Array.from(root.querySelectorAll<HTMLAnchorElement>('nav a')).map((a) => [
      a.textContent?.trim(),
      a.href,
      a.target,
    ]);
  return { root, links, fixture };
}

describe('InstanceFooter', () => {
  afterEach(() => {
    configureRegion(undefined, document);
    delete document.documentElement.dataset['theme'];
    localStorage.clear();
  });

  it('is empty for an instance that says nothing', async () => {
    const { root } = await render();
    expect(root.textContent?.trim()).toBe('');
    expect(root.querySelector('nav, select')).toBeNull();
  });

  it("shows the instance's own links first, then its policies and help in a fixed order", async () => {
    const { root, links } = await render({
      links: {
        source: 'https://code.example/poetry',
        preferences: 'https://poetry.example/?privacy=analytics',
        support: 'mailto:help@example.com',
        documentation: '/docs',
        privacy: '/privacy',
        terms: 'https://poetry.example/terms',
      },
      navigation: { customLinks: [{ label: 'Handbook', url: '/handbook' }] },
    });
    expect(links()).toEqual([
      ['Handbook', `${location.origin}/handbook`, ''],
      ['Documentation', `${location.origin}/docs`, ''],
      ['Terms', 'https://poetry.example/terms', '_blank'],
      ['Privacy', `${location.origin}/privacy`, ''],
      ['Support', 'mailto:help@example.com', ''],
      ['Preferences', 'https://poetry.example/?privacy=analytics', '_blank'],
      ['Source code', 'https://code.example/poetry', '_blank'],
    ]);
    expect(root.querySelector('nav')?.getAttribute('aria-label')).toBe('Help and policies');
  });

  it('links the maker, unless the instance hides the line', async () => {
    const { root } = await render({ navigation: { showPoweredBy: true } });
    const maker = root.querySelector('a')!;
    expect([maker.textContent?.trim(), maker.href, maker.target]).toEqual([
      'Powered by Jagveer',
      'https://jagveer.com/',
      '_blank',
    ]);
  });

  it('lets people choose their region, and says so when the browser keeps nothing', async () => {
    const { root, fixture } = await render({
      instance: {
        id: 'poetry',
        productId: 'ayrport',
        supportedLocales: ['en-US', 'fr'],
        defaultLocale: 'fr',
      },
    });
    const select = root.querySelector('select')!;
    expect(select.closest('label')!.textContent).toContain('Region');
    expect(select.value).toBe('fr');

    const keep = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    select.value = 'en-US';
    select.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(root.querySelector('[role=alert]')?.textContent).toContain('Could not save the choice.');
    expect(select.value).toBe('fr');
    keep.mockRestore();
  });

  it('has the theme for a visitor, and leaves it to the settings of someone signed in', async () => {
    const branding = { branding: { allowUserTheme: true } };
    const { root, fixture } = await render(branding);
    const select = root.querySelector('select')!;
    select.value = 'light';
    select.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(document.documentElement.dataset['theme']).toBe('light');

    TestBed.resetTestingModule();
    expect((await render(branding)).root.querySelector('select')!.value).toBe('light');
    TestBed.resetTestingModule();
    const signedIn = await render(branding, new StubAuthProvider().signIn());
    expect(signedIn.root.querySelector('select')).toBeNull();
  });
});
