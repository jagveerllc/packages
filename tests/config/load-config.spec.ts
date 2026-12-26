import { loadConfig } from '@jagveerllc/platform/config';
import customization from '../../contracts/customization-v1.json';

const answer = {
  app: { name: 'Stories East', version: '1.2.3' },
  signIn: { authority: 'https://login.example.org/realms/main', clientId: 'stories-east' },
  account: {
    account: 'https://account.example.org/?product=stories-east',
    billing: 'javascript:0',
  },
  customization,
  settings: { maxUploadMegabytes: 200 },
};

function answers(body: unknown) {
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => body });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('the configuration', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is read once, past the cache', async () => {
    const fetch = answers(answer);
    const config = await loadConfig<{ maxUploadMegabytes: number }>();
    expect(fetch).toHaveBeenCalledWith(
      '/api/config',
      expect.objectContaining({ cache: 'no-store' })
    );
    expect(config.app).toEqual(answer.app);
    expect(config.signIn).toEqual(answer.signIn);
    expect(config.customization.instance.id).toBe('stories-east');
    expect(config.settings.maxUploadMegabytes).toBe(200);
  });

  it('keeps only web addresses of the account center', async () => {
    answers(answer);
    expect((await loadConfig()).account).toEqual({ account: answer.account.account });
    answers({ ...answer, account: undefined, settings: undefined });
    expect(await loadConfig()).toMatchObject({ account: {}, settings: {} });
  });

  it('is refused when something the app cannot start without is missing', async () => {
    answers(null);
    await expect(loadConfig()).rejects.toThrow('"name"');
    answers({ ...answer, signIn: { authority: 'https://login.example.org' } });
    await expect(loadConfig()).rejects.toThrow('"clientId"');
    answers({ ...answer, customization: undefined });
    await expect(loadConfig()).rejects.toThrow();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }));
    await expect(loadConfig()).rejects.toThrow('HTTP 503');
  });
});
