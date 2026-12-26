import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TabDirective, TabListDirective } from '@jagveerllc/platform/ui';

@Component({
  imports: [TabDirective, TabListDirective],
  template: `
    <div appTabList aria-label="Project">
      @for (id of ['a', 'b', 'c', 'd']; track id) {
        <button
          [appTab]="shown() === id"
          [controls]="'panel-' + id"
          [id]="id"
          [disabled]="id === 'c'"
          (click)="shown.set(id)"
        >
          {{ id }}
        </button>
      }
      <div appTabList aria-label="Inner"><button appTab id="inner">Inner</button></div>
    </div>
    <div role="radiogroup" appTabList aria-label="Visibility">
      <button
        role="radio"
        id="r1"
        [attr.aria-checked]="chosen() === 'r1'"
        (click)="chosen.set('r1')"
      >
        One
      </button>
      <button
        role="radio"
        id="r2"
        [attr.aria-checked]="chosen() === 'r2'"
        (click)="chosen.set('r2')"
      >
        Two
      </button>
    </div>
  `,
})
class Host {
  readonly shown = signal('a');
  readonly chosen = signal('');
}

async function setup() {
  const fixture = TestBed.createComponent(Host);
  document.body.append(fixture.nativeElement as HTMLElement);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const get = (id: string) => root.querySelector<HTMLElement>('#' + id)!;
  const press = async (id: string, key: string, init: KeyboardEventInit = {}) => {
    get(id).focus();
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    get(id).dispatchEvent(event);
    await fixture.whenStable();
    return event.defaultPrevented;
  };
  return { host: fixture.componentInstance, root, get, press };
}

describe('TabListDirective', () => {
  it('puts only the selected tab in the Tab order and names its panel', async () => {
    const { root, get } = await setup();
    expect(root.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe('Project');
    expect(get('a').getAttribute('role')).toBe('tab');
    expect(get('a').getAttribute('type')).toBe('button');
    expect(get('a').getAttribute('aria-selected')).toBe('true');
    expect(get('a').getAttribute('aria-controls')).toBe('panel-a');
    expect(get('a').tabIndex).toBe(0);
    expect(get('b').getAttribute('aria-selected')).toBe('false');
    expect(get('b').tabIndex).toBe(-1);
  });

  it('moves with the arrows, Home and End, skips a disabled tab and wraps', async () => {
    const { host, get, press } = await setup();
    await press('a', 'ArrowRight');
    expect(host.shown()).toBe('b');
    expect(document.activeElement).toBe(get('b'));
    await press('b', 'ArrowRight');
    expect(host.shown()).toBe('d');
    await press('d', 'ArrowRight');
    expect(host.shown()).toBe('a');
    await press('a', 'ArrowLeft');
    expect(host.shown()).toBe('d');
    await press('d', 'Home');
    expect(host.shown()).toBe('a');
    await press('a', 'End');
    expect(host.shown()).toBe('d');
  });

  it('leaves other keys, shortcuts and an inner list alone', async () => {
    const { host, press } = await setup();
    expect(await press('a', 'ArrowDown')).toBe(false);
    expect(await press('a', 'ArrowLeft', { altKey: true })).toBe(false);
    await press('inner', 'ArrowRight');
    expect(host.shown()).toBe('a');
  });

  it('moves in a group of radio buttons with every arrow', async () => {
    const { host, press } = await setup();
    await press('r1', 'ArrowDown');
    expect(host.chosen()).toBe('r2');
    await press('r2', 'ArrowRight');
    expect(host.chosen()).toBe('r1');
  });
});
