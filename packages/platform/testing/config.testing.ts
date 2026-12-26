import type { Provider } from '@angular/core';
import {
  type Customization,
  PLATFORM_CONFIG,
  type PlatformConfig,
  parseCustomization,
} from '@jagveerllc/platform/config';

type Section<T> = T extends readonly unknown[] ? T : T extends object ? Partial<T> : T;
export type TestSettings = Partial<Omit<PlatformConfig, 'customization'>> & {
  /** Only what the test is about. The rest is an instance without settings of its own. */
  customization?: { [K in keyof Customization]?: Section<Customization[K]> };
};

/** The configuration of an app called "Example", with what the test changes. */
export function testConfig(overrides: TestSettings = {}): PlatformConfig {
  const defaults = parseCustomization({
    version: 1,
    instance: { id: 'example', productId: 'example' },
  });
  const customization = Object.fromEntries(
    Object.entries(defaults).map(([key, section]) => {
      const change = overrides.customization?.[key as keyof Customization];
      const replaces = change === undefined || Array.isArray(change) || typeof change !== 'object';
      return [key, replaces ? (change ?? section) : { ...(section as object), ...change }];
    })
  ) as unknown as Customization;
  const account = 'https://account.example.com';
  return {
    app: { name: 'Example', version: '1.0.0' },
    signIn: { authority: 'https://login.example.com/realms/example', clientId: 'example' },
    account: {
      account: `${account}/?product=example`,
      billing: `${account}/billing?product=example`,
      usage: `${account}/usage?product=example`,
      upgrade: `${account}/billing?product=example`,
      createTeam: `${account}/teams/new?product=example`,
      manageWorkspace: `${account}/members?product=example`,
      decisions: `${account}/decisions?product=example`,
      email: `${account}/email?product=example`,
      welcome: `${account}/welcome?product=example`,
    },
    bugReports: false,
    settings: {},
    ...overrides,
    customization,
  };
}

export function provideTestConfig(overrides?: TestSettings): Provider {
  return { provide: PLATFORM_CONFIG, useValue: testConfig(overrides) };
}
