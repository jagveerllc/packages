import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { formatBytes } from '@jagveerllc/platform/i18n';
import { filesPage, workspaceSettingsPages } from '@jagveerllc/platform/settings';
import { Workspaces, workspaceGuard } from '@jagveerllc/platform/shell';
import { StubAuthProvider, provideTestApp, testWorkspace } from '@jagveerllc/platform/testing';

const URL = '/api/workspaces/ada/files/usage';
const GIB = 1024 ** 3;

async function open(limits: Record<string, number | null>) {
  TestBed.configureTestingModule({
    providers: [
      provideTestApp({ auth: new StubAuthProvider().signIn() }),
      provideRouter([
        {
          path: 'w/:slug',
          canActivate: [workspaceGuard],
          children: [workspaceSettingsPages([filesPage('Both count pictures.')])],
        },
      ]),
    ],
  });
  TestBed.inject(Workspaces).setWorkspaces([testWorkspace({ entitlements: { limits } })]);
  const harness = await RouterTestingHarness.create('/w/ada/settings/files');
  const root = harness.fixture.nativeElement as HTMLElement;
  return {
    backend: TestBed.inject(HttpTestingController),
    text: (selector: string) =>
      [...root.querySelectorAll(selector)].map((e) => e.textContent.replace(/\s+/g, ' ').trim()),
    retry: () => root.querySelector<HTMLElement>('[data-testid="files-error"] button')!.click(),
    settle: async () => {
      await new Promise((resolve) => setTimeout(resolve));
      await harness.fixture.whenStable();
    },
  };
}

describe('filesPage', () => {
  const used = {
    storedBytes: 1.5 * GIB,
    downloadedBytes: 1.8 * GIB,
    downloadsResetAt: '2027-01-01T00:00:00Z',
  };

  it("shows what is used next to the plan's limits, and when downloads start again", async () => {
    const page = await open({ storage_mb: 5120, monthly_delivery_mb: 2048 });
    page.backend.expectOne(URL).flush(used);
    await page.settle();
    expect(page.text('app-limit-meter')).toEqual([
      'Storage1.5 GiB of 5 GiB used',
      'Downloads this month1.8 GiB of 2 GiB used',
    ]);
    expect(page.text('[data-testid="files-usage"] > p')[0]).toMatch(
      /^Both count pictures\. At the limit .* until January 1\. Members still can/
    );
    expect(page.text('[data-testid="limit-notice"] > span:first-child')).toEqual([
      'This workspace has used 1.8 GiB of 2 GiB of downloads.',
    ]);
  });

  it('says nothing about a limit that the plan lacks', async () => {
    const page = await open({ storage_mb: null });
    page.backend.expectOne(URL).flush(used);
    await page.settle();
    expect(page.text('app-limit-meter')).toEqual([
      'Storage1.5 GiB used',
      'Downloads this month1.8 GiB used',
    ]);
    expect(page.text('[data-testid="files-usage"] > p')).toEqual(['Both count pictures.']);
  });

  it('distinguishes missing and zero limits without false full meters', async () => {
    const page = await open({ monthly_delivery_mb: 0 });
    page.backend.expectOne(URL).flush(used);
    await page.settle();
    expect(page.text('[role="meter"]')).toEqual([]);
    expect(page.text('app-limit-meter')).toEqual([
      'Storage1.5 GiB used',
      'Downloads this month1.8 GiB used',
    ]);
    expect(page.text('[data-testid="limit-notice"] > span:first-child')).toEqual([
      "This workspace's plan doesn't include downloads.",
    ]);
    expect(page.text('[data-testid="files-usage"] > p')).toEqual(['Both count pictures.']);
  });

  it('says when it could not load, and tries again', async () => {
    const page = await open({});
    page.backend.expectOne(URL).flush(null, { status: 403, statusText: 'Forbidden' });
    await page.settle();
    page.retry();
    await new Promise((resolve) => setTimeout(resolve));
    page.backend.expectOne(URL).flush(used);
    await page.settle();
    expect(page.text('[data-testid="files-error"]')).toEqual([]);
  });
});

it('writes a size in steps of 1,024, rounded for people', () => {
  expect([0, 1536, 340.4 * 1024 ** 2, 9.96 * GIB, 25 * GIB].map(formatBytes)).toEqual([
    '0 B',
    '1.5 KiB',
    '340 MiB',
    '10 GiB',
    '25 GiB',
  ]);
});

it('keeps small byte counts and promotes rounded units', () => {
  expect([NaN, Infinity, 1, 51, -5 * GIB, 1023.6 * 1024].map(formatBytes)).toEqual([
    '',
    '',
    '1 B',
    '51 B',
    '-5 GiB',
    '1 MiB',
  ]);
});
