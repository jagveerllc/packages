import { TestBed } from '@angular/core/testing';
import { LimitMeter, LimitNotice, Workspaces } from '@jagveerllc/platform/shell';

function notice(used: number, limit: number | null, canManage = true) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: Workspaces,
        useValue: {
          canManage: () => canManage,
          accountUrl: () => 'https://account.example.com/billing',
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(LimitNotice);
  fixture.componentRef.setInput('what', 'simulations');
  fixture.componentRef.setInput('used', used);
  fixture.componentRef.setInput('limit', limit);
  fixture.detectChanges();
  return (fixture.nativeElement as HTMLElement).querySelector('[data-testid="limit-notice"]');
}

describe('LimitNotice', () => {
  it('tells people before they meet a limit, more clearly each time', () => {
    expect(notice(6, 10)).toBeNull();
    expect(notice(1_000_000, null)).toBeNull();
    expect(notice(7, 10)?.className).toContain('notice-info');
    expect(notice(9, 10)?.className).toContain('notice-warning');
    expect(notice(9, 10)?.textContent).toContain('This workspace has used 9 of 10 simulations.');
    expect(notice(10, 10)?.className).toContain('notice-danger');
    expect(notice(12, 10)?.textContent).toContain('has used all 10 simulations of its plan');
    expect(notice(0, 0)?.textContent).toContain(
      "This workspace's plan doesn't include simulations."
    );
  });

  it('offers the upgrade to those who can buy it', () => {
    expect(notice(10, 10)?.querySelector('a')?.textContent).toBe('Upgrade');
    const member = notice(10, 10, false);
    expect(member?.querySelector('a')).toBeNull();
    expect(member?.textContent).toContain('An Owner or Admin can upgrade the plan.');
  });
});

describe('LimitMeter', () => {
  function meter(used: number, limit: number | null) {
    const fixture = TestBed.createComponent(LimitMeter);
    fixture.componentRef.setInput('label', 'Storage');
    fixture.componentRef.setInput('used', used);
    fixture.componentRef.setInput('limit', limit);
    fixture.componentRef.setInput('format', (value: number) => `${value} GB`);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('says in words what the bar shows', () => {
    const bar = meter(1.2, 2).querySelector('[role="meter"]')!;
    expect(bar.getAttribute('aria-valuenow')).toBe('60');
    expect(bar.getAttribute('aria-valuetext')).toBe('1.2 GB of 2 GB used');
    expect(meter(3, 2).querySelector('[role="meter"]')!.getAttribute('aria-valuenow')).toBe('100');
  });

  it('has no bar without a limit', () => {
    const root = meter(3, null);
    expect(root.querySelector('[role="meter"]')).toBeNull();
    expect(root.textContent).toContain('3 GB used');
  });
});
