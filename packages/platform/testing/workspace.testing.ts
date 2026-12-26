import type { Workspace } from '@jagveerllc/platform/shell';

/** A Personal workspace on the free plan, with what the test changes. `workspaces.setWorkspaces([testWorkspace()])`. */
export function testWorkspace<T extends Workspace = Workspace>(
  overrides: Partial<Omit<T, 'entitlements'>> & { entitlements?: Partial<T['entitlements']> } = {}
): T {
  const { entitlements, ...fields } = overrides;
  const name = overrides.name ?? 'Ada';
  const slug = overrides.slug ?? name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return {
    id: `${slug}-id`,
    externalId: `${slug}-external`,
    slug,
    name,
    kind: 'Personal',
    role: 'Owner',
    ...fields,
    entitlements: { tier: 'free', features: [], limits: {}, included: true, ...entitlements },
  } as unknown as T;
}
