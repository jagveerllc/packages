import {
  chordKeys,
  chordWords,
  isApplePlatform,
  isPaletteKey,
  platformNote,
} from '@jagveerllc/platform/palette';

const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', { bubbles: true, ...init });

describe('shortcuts', () => {
  it('shows ⌘ and ⌥ on a Mac and Ctrl and Alt elsewhere', () => {
    expect(chordKeys('Mod+Alt+M', true)).toEqual(['⌘', '⌥', 'M']);
    expect(chordKeys('Mod+Alt+M', false)).toEqual(['Ctrl', 'Alt', 'M']);
    expect(chordKeys('Mod+Shift+Z', true)).toEqual(['⌘', '⇧', 'Z']);
    expect(chordKeys('ArrowDown', false)).toEqual(['↓']);
    expect(chordKeys('Escape', false)).toEqual(['Esc']);
  });

  it('says a chord in words for screen readers', () => {
    expect(chordWords('Mod+K', true)).toBe('Command K');
    expect(chordWords('Mod+Alt+M', false)).toBe('Control Alt M');
    expect(chordWords('Mod+Alt+1', true)).toBe('Command Option 1');
    expect(chordWords('?', false)).toBe('Question mark');
  });

  it('spells notes for the platform', () => {
    expect(platformNote('Mod+K adds a link: press Alt+F10 first.', false)).toBe(
      'Ctrl+K adds a link: press Alt+F10 first.'
    );
    expect(platformNote('Mod+K adds a link: press Alt+F10 first.', true)).toBe(
      '⌘K adds a link: press ⌥F10 first.'
    );
  });

  it('knows Apple platforms', () => {
    expect(isApplePlatform({ platform: 'MacIntel', userAgent: '' })).toBe(true);
    expect(isApplePlatform({ platform: 'iPad', userAgent: '' })).toBe(true);
    expect(isApplePlatform({ platform: 'Win32', userAgent: '' })).toBe(false);
    expect(isApplePlatform({ platform: '', userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' })).toBe(
      false
    );
    expect(isApplePlatform(undefined)).toBe(false);
  });

  it('takes ⌘K on a Mac and Ctrl+K elsewhere, nothing else', () => {
    expect(isPaletteKey(key({ key: 'k', metaKey: true }), true)).toBe(true);
    expect(isPaletteKey(key({ key: 'K', ctrlKey: true }), false)).toBe(true);
    // Ctrl+K in a Mac's text field deletes to the end of the line.
    expect(isPaletteKey(key({ key: 'k', ctrlKey: true }), true)).toBe(false);
    expect(isPaletteKey(key({ key: 'k', ctrlKey: true, shiftKey: true }), false)).toBe(false);
    expect(isPaletteKey(key({ key: 'k', ctrlKey: true, altKey: true }), false)).toBe(false);
    expect(isPaletteKey(key({ key: 'j', ctrlKey: true }), false)).toBe(false);
  });
});
