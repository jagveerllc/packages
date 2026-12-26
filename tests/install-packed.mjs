import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

// Exercise the exact package contents using the host's Angular runtime.
// Only replace generated dependencies under this fixture's own node_modules.
for (const name of ['design', 'platform']) {
  const { version } = JSON.parse(readFileSync(`packages/${name}/package.json`, 'utf8'));
  const target = join('tests', 'node_modules', '@jagveerllc', name);
  rmSync(target, { force: true, recursive: true });
  mkdirSync(target, { recursive: true });
  execFileSync('tar', [
    '-xzf',
    `artifacts/jagveerllc-${name}-${version}.tgz`,
    '--strip-components=1',
    '-C',
    target,
  ]);
}
