import { TestBed } from '@angular/core/testing';
import { AuthService, DeviceDrafts } from '@jagveerllc/platform/auth';
import { StubAuthProvider, provideTestApp } from '@jagveerllc/platform/testing';

function setup() {
  const auth = new StubAuthProvider().signIn();
  TestBed.configureTestingModule({ providers: [provideTestApp({ auth })] });
  return { auth, drafts: TestBed.inject(DeviceDrafts), service: TestBed.inject(AuthService) };
}

describe('DeviceDrafts', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.useRealTimers());

  it('gives back what the same person wrote, and nobody else', () => {
    const { auth, drafts } = setup();
    drafts.write('article.42', { title: 'Rockets' });
    expect(drafts.read<{ title: string }>('article.42')?.value.title).toBe('Rockets');
    expect(drafts.read('article.4')).toBeNull();
    auth.signIn({ sub: 'user-2' });
    expect(drafts.read('article.42')).toBeNull();
    drafts.write('article.42', 'theirs');
    auth.signIn();
    drafts.remove('article.42');
    expect(drafts.read('article.42')).toBeNull();
    auth.signIn({ sub: 'user-2' });
    expect(drafts.read('article.42')?.value).toBe('theirs');
  });

  it('keeps them when a session ends by itself, and removes them when the person signs out', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { auth, drafts, service } = setup();
    drafts.write('post', 'half a sentence');
    await service.sessionRejected(null);
    expect(service.isAuthenticated()).toBe(false);
    expect(drafts.read('post')).toBeNull();
    auth.signIn();
    expect(drafts.read('post')?.value).toBe('half a sentence');
    await service.logout();
    auth.signIn();
    expect(drafts.read('post')).toBeNull();
  });

  it('keeps nothing that a page saves while the person signs out', async () => {
    const { auth, drafts, service } = setup();
    drafts.write('post', 'half');
    const leave = service.logout();
    drafts.write('post', 'half a sentence');
    await leave;
    expect(localStorage).toHaveLength(0);
    auth.signIn();
    drafts.write('post', 'another day');
    expect(drafts.read('post')?.value).toBe('another day');
  });

  it('forgets drafts after a week, and what it cannot read', () => {
    vi.useFakeTimers();
    const { drafts } = setup();
    drafts.write('post', 'old');
    vi.advanceTimersByTime(6 * 86_400_000);
    expect(drafts.read('post')?.value).toBe('old');
    vi.advanceTimersByTime(86_400_000);
    expect(drafts.read('post')).toBeNull();
    expect(localStorage).toHaveLength(0);
    localStorage.setItem('example.draft.user-9.post', '{');
    localStorage.setItem('other.draft.user-9.post', '{');
    TestBed.resetTestingModule();
    setup();
    expect(Object.keys(localStorage)).toEqual(['other.draft.user-9.post']);
  });

  it('does without storage', () => {
    const { drafts } = setup();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
    expect(() => drafts.write('post', 'x')).not.toThrow();
    vi.restoreAllMocks();
    expect(drafts.read('post')).toBeNull();
  });
});
