import { parseCustomization } from './customization';
import type { PlatformConfig } from './host';

/** Reads the config document. Rejects when the server can't be reached, refuses, or sends something else. */
export async function loadConfig<Settings>(url = '/api/config'): Promise<PlatformConfig<Settings>> {
  const response = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' });
  if (!response.ok) throw new Error(`GET ${url} failed with HTTP ${response.status}`);
  return parseConfig<Settings>(await response.json());
}

export function parseConfig<Settings>(raw: unknown): PlatformConfig<Settings> {
  const config = record(raw);
  const app = record(config['app']);
  const signIn = record(config['signIn']);
  return {
    app: { name: text(app, 'name'), version: text(app, 'version') },
    signIn: { authority: text(signIn, 'authority'), clientId: text(signIn, 'clientId') },
    account: Object.fromEntries(
      Object.entries(record(config['account'])).filter(
        ([, url]) => typeof url === 'string' && /^https?:\/\//i.test(url)
      )
    ),
    customization: parseCustomization(config['customization']),
    bugReports: config['bugReports'] === true,
    ...(config['textOnlyBugReports'] === true && { textOnlyBugReports: true }),
    ...(config['supportAnswersBugReports'] === true && { supportAnswersBugReports: true }),
    settings: record(config['settings']) as Settings,
  };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(block: Record<string, unknown>, key: string): string {
  const value = block[key];
  if (typeof value !== 'string' || !value) throw new Error(`The configuration has no "${key}".`);
  return value;
}
