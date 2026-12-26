import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { copyText, reducedMotion, scrollBehavior } from '@jagveerllc/platform/ui';

describe('reducedMotion', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('follows what the person set, until its owner is gone', () => {
    const media = Object.assign(new EventTarget(), { matches: true });
    const removed = vi.spyOn(media, 'removeEventListener');
    vi.stubGlobal('matchMedia', () => media);
    const reduced = TestBed.runInInjectionContext(reducedMotion);
    expect(reduced()).toBe(true);
    expect(scrollBehavior()).toBe('auto');
    media.matches = false;
    media.dispatchEvent(new Event('change'));
    expect(reduced()).toBe(false);
    expect(scrollBehavior()).toBe('smooth');
    TestBed.resetTestingModule();
    expect(removed).toHaveBeenCalled();
  });
});

describe('copyText', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('says whether the browser took the text', async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await copyText('a')).toBe(true);
    expect(await copyText('b')).toBe(false);
    vi.stubGlobal('navigator', {});
    expect(await copyText('c')).toBe(false);
  });
});
