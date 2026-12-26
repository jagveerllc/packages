import { TestBed } from '@angular/core/testing';
import { ToastService, ToastContainerComponent } from '@jagveerllc/platform/ui';

describe('ToastContainerComponent', () => {
  it('shows every link of a toast, in order, opening in a new tab', () => {
    const fixture = TestBed.createComponent(ToastContainerComponent);
    TestBed.inject(ToastService).warning(
      'This workspace has used its included usage for this period.',
      6000,
      [
        { label: 'View usage', href: 'https://account.example.com/usage?product=example' },
        { label: 'Upgrade', href: 'https://account.example.com/upgrade?product=example' },
      ]
    );
    fixture.detectChanges();

    const links = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>(
        '[data-testid="toast-link"]'
      ),
    ];
    expect(links.map((link) => link.textContent?.trim())).toEqual(['View usage', 'Upgrade']);
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      'https://account.example.com/usage?product=example',
      'https://account.example.com/upgrade?product=example',
    ]);
    expect(links.every((link) => link.target === '_blank' && link.rel.includes('noopener'))).toBe(
      true
    );
  });

  it('shows two links with the same URL without a duplicate-key warning (NG0955)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fixture = TestBed.createComponent(ToastContainerComponent);
    TestBed.inject(ToastService).warning('Spent', 6000, [
      { label: 'View usage', href: 'https://account.example.com/billing?product=example' },
      { label: 'Upgrade', href: 'https://account.example.com/billing?product=example' },
    ]);
    fixture.detectChanges();

    const links = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll('[data-testid="toast-link"]'),
    ];
    expect(links.map((link) => link.textContent?.trim())).toEqual(['View usage', 'Upgrade']);
    expect(warn.mock.calls.flat().join(' ')).not.toContain('NG0955');
  });

  it('keeps actions available while focused and announces errors separately', () => {
    vi.useFakeTimers();
    try {
      const fixture = TestBed.createComponent(ToastContainerComponent);
      const service = TestBed.inject(ToastService);
      service.warning('Spent', 6000, [{ label: 'Usage', href: '/usage' }]);
      service.error('Service unavailable');
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('[role="alert"]')?.textContent).toContain('Service unavailable');
      expect(el.querySelector('[role="status"]')?.textContent).not.toContain('Service unavailable');
      const link = el.querySelector<HTMLAnchorElement>('[role="status"] a')!;
      link.focus();
      vi.advanceTimersByTime(20000);
      expect(service.toasts().map((toast) => toast.message)).toEqual(['Spent']);
      link.blur();
      vi.advanceTimersByTime(8000);
      expect(service.toasts()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows no link for a toast without any', () => {
    const fixture = TestBed.createComponent(ToastContainerComponent);
    TestBed.inject(ToastService).error('Something failed');
    fixture.detectChanges();

    expect(
      (fixture.nativeElement as HTMLElement).querySelector('[data-testid="toast-link"]')
    ).toBeNull();
  });
});
