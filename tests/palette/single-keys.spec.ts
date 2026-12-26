import { TestBed } from '@angular/core/testing';
import { SingleKeys } from '@jagveerllc/platform/palette';
import { StubAuthProvider, provideTestApp } from '@jagveerllc/platform/testing';

describe('SingleKeys', () => {
  let keys: SingleKeys;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideTestApp({ auth: new StubAuthProvider() })],
    });
    keys = TestBed.inject(SingleKeys);
    document.body.innerHTML = `
      <button></button> <input /> <input type="checkbox" /> <textarea></textarea>
      <div contenteditable="true"><p></p></div>`;
  });
  afterEach(() => {
    document.body.innerHTML = '';
    localStorage.clear();
  });

  function press(key: string, on = 'button', init: KeyboardEventInit = {}): string | null {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    let pressed: string | null = null;
    document.addEventListener('keydown', (e) => (pressed = keys.pressed(e)), { once: true });
    document.querySelector(on)!.dispatchEvent(event);
    return pressed;
  }

  it('says which key was pressed on its own', () => {
    expect(press('?', 'button', { shiftKey: true })).toBe('?');
    expect(press('N', 'button', { shiftKey: true })).toBe('n');
    expect(press('j', 'input[type="checkbox"]')).toBe('j');
  });

  it('leaves text, longer shortcuts, other keys and an open dialog alone', () => {
    expect(press('n', 'input')).toBeNull();
    expect(press('n', 'textarea')).toBeNull();
    expect(press('n', '[contenteditable] p')).toBeNull();
    expect(press('n', 'button', { ctrlKey: true })).toBeNull();
    expect(press('n', 'button', { metaKey: true })).toBeNull();
    expect(press('n', 'button', { altKey: true })).toBeNull();
    expect(press('n', 'button', { isComposing: true })).toBeNull();
    expect(press('Enter')).toBeNull();
    document
      .querySelector('button')!
      .addEventListener('keydown', (e) => e.preventDefault(), { once: true });
    expect(press('n')).toBeNull();
    document.body.insertAdjacentHTML('beforeend', '<div aria-modal="true"></div>');
    expect(press('n')).toBeNull();
  });

  it('is on until the person turns it off', () => {
    expect(keys.on()).toBe(true);
    keys.turn(false);
    expect(press('n')).toBeNull();
    keys.turn(true);
    expect(press('n')).toBe('n');
  });
});
