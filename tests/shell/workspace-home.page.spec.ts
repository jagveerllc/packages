import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import {
  WorkspaceHomePage,
  Workspaces,
  type WorkspacesStatus,
  admissionNotice,
} from '@jagveerllc/platform/shell';

async function render(initial: WorkspacesStatus, code = 'admission-pending') {
  let status = initial;
  const navigateByUrl = vi.fn(async () => true);
  const service = {
    admission: () => admissionNotice(new HttpErrorResponse({ status: 403, error: { code } })),
    status: () => status,
    accountUrl: () => null,
    ensureLoaded: vi.fn(async () => {}),
    destination: vi.fn((url: string | null) => url),
    reload: vi.fn(async () => {
      status = 'ready';
    }),
    waitUntilReady: vi.fn(async () => false),
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: Workspaces, useValue: service },
      { provide: Router, useValue: { navigateByUrl } },
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { queryParamMap: convertToParamMap({ returnUrl: '/invitation' }) } },
      },
    ],
  });
  const fixture = TestBed.createComponent(WorkspaceHomePage);
  await fixture.whenStable();
  return { fixture, root: fixture.nativeElement as HTMLElement, service, navigate: navigateByUrl };
}

describe('WorkspaceHomePage', () => {
  it('keeps the person on the admission notice until the server lets them in', async () => {
    const { root, navigate, service } = await render('error');
    expect(root.textContent).toContain('Approval required');
    expect(service.destination).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    root.querySelector('button')!.click();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledOnce());
    expect(service.reload).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith('/invitation', { replaceUrl: true });
  });

  it('keeps unrelated refusals separate from registration policy', async () => {
    const { root, navigate } = await render('error', 'not-a-member');
    expect(root.textContent).toContain("Your workspaces couldn't be loaded");
    expect(root.querySelector('[data-testid=admission]')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    expect(
      admissionNotice(new HttpErrorResponse({ status: 500, error: { code: 'admission-denied' } }))
    ).toBeNull();
  });

  it('does not leave when a new account took too long', async () => {
    const { root, service, navigate } = await render('not-ready');
    expect(service.waitUntilReady).toHaveBeenCalledOnce();
    expect(root.textContent).toContain("Your account isn't ready yet");
    expect(root.querySelector('a')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });
});
