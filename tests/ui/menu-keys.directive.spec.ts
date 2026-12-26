import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { MenuKeysDirective } from '@jagveerllc/platform/ui';

@Component({
  standalone: true,
  imports: [MenuKeysDirective],
  template: `
    <button #opener type="button" data-testid="opener">More</button>
    <button type="button" data-testid="other">Other menu</button>
    @if (open()) {
      <div role="menu" [appMenuKeys]="opener" (closeMenu)="open.set(false)">
        <button type="button" role="menuitem" style="display: none" data-testid="phone-only">
          Star
        </button>
        <button type="button" role="menuitem" data-testid="first">Download</button>
        <button type="button" role="menuitem" disabled data-testid="disabled">Import</button>
        <button type="button" role="menuitem" data-testid="last">Print</button>
      </div>
    }
  `,
})
class HostComponent {
  readonly open = signal(true);
}

describe('MenuKeysDirective', () => {
  it('closes when another menu takes focus, but leaves its own toggle alone', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    root.querySelector<HTMLElement>('[data-testid="opener"]')!.focus();
    expect(fixture.componentInstance.open()).toBe(true);
    root.querySelector<HTMLElement>('[data-testid="other"]')!.focus();
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('closes on a click elsewhere, such as in a frame, but not on one in the menu', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    document.body.append(fixture.nativeElement);
    fixture.detectChanges();
    await fixture.whenStable();
    const { open } = fixture.componentInstance;
    fixture.nativeElement.querySelector('[data-testid="last"]').click();
    expect(open()).toBe(true);
    document.body.click();
    expect(open()).toBe(false);

    open.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    const frame = document.createElement('iframe');
    document.body.append(frame);
    window.dispatchEvent(new Event('blur'));
    await new Promise((resolve) => setTimeout(resolve));
    expect(open()).toBe(true);
    const active = vi.spyOn(document, 'activeElement', 'get').mockReturnValue(frame);
    window.dispatchEvent(new Event('blur'));
    await new Promise((resolve) => setTimeout(resolve));
    active.mockRestore();
    expect(open()).toBe(false);
    frame.remove();
    fixture.nativeElement.remove();
  });

  it('closes after navigation even if focus does not move', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: 'next', children: [] }])],
    });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.componentInstance.open()).toBe(true);
    await TestBed.inject(Router).navigateByUrl('/?q=late#results');
    expect(fixture.componentInstance.open()).toBe(true);
    await TestBed.inject(Router).navigateByUrl('/next');
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('closes on rotation but ignores height-only resizing', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    window.dispatchEvent(new Event('resize'));
    expect(fixture.componentInstance.open()).toBe(true);
    const width = window.innerWidth;
    try {
      vi.stubGlobal('innerWidth', width + 1);
      window.dispatchEvent(new Event('resize'));
      expect(fixture.componentInstance.open()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('focuses the first item shown, and Up and Down skip hidden and disabled items', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    await fixture.whenStable();
    const q = (id: string) =>
      fixture.nativeElement.querySelector(`[data-testid="${id}"]`) as HTMLElement;
    const key = (k: string) =>
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: k, bubbles: true })
      );

    expect(document.activeElement).toBe(q('first'));
    key('ArrowDown');
    expect(document.activeElement).toBe(q('last'));
    key('ArrowDown');
    expect(document.activeElement).toBe(q('first'));
    key('ArrowUp');
    expect(document.activeElement).toBe(q('last'));
    key('Home');
    expect(document.activeElement).toBe(q('first'));

    key('p');
    expect(document.activeElement).toBe(q('last'));
    key('Escape');
    fixture.detectChanges();
    expect(fixture.componentInstance.open()).toBe(false);
    expect(document.activeElement).toBe(q('opener'));
    fixture.nativeElement.remove();
  });
});
