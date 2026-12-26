// Run after npm run pack:all. The disposable consumer has no workspace, source aliases
// or legacy npm settings. The oldest and newest supported host Angular versions must resolve one runtime.
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const { version, devDependencies } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const angular = ['common', 'compiler', 'core', 'forms', 'localize', 'platform-browser', 'router'];
const platform = join(root, 'packages/platform');
const entries = readdirSync(platform).filter((name) =>
  existsSync(join(platform, name, 'ng-package.json'))
);
const probe = `
  import '@angular/compiler';
  import { strict as assert } from 'node:assert';
  import { readFileSync } from 'node:fs';
  import { PLATFORM_CONFIG, parseCustomization, platformConfigToken } from '@jagveerllc/platform/config';
  const entries = ${JSON.stringify(entries)};
  const locks = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages;
  assert.deepEqual(Object.keys(locks).filter(k => k.endsWith('node_modules/@angular/core')), ['node_modules/@angular/core']);
  const example = parseCustomization({ version: 1, instance: { id: 'news-east', productId: 'ayrport' } });
  assert.equal(example.instance.id, 'news-east');
  assert.equal(platformConfigToken(), PLATFORM_CONFIG);
  for (const name of entries) assert.ok(Object.keys(await import('@jagveerllc/platform/' + name)).length > 0, name);
  assert.ok(readFileSync(new URL(import.meta.resolve('@jagveerllc/design/tokens.css'))).length > 0);
  assert.ok((await import('./node_modules/@jagveerllc/platform/test-accounts/src/app.mjs')).createApp({ url: 'http://localhost' }));
  console.log('Strict consumer and all entry points passed with Angular', locks['node_modules/@angular/core'].version);
`;

for (const framework of ['22.3.0', '22.3.4']) {
  const cwd = mkdtempSync(join(tmpdir(), 'jagveer-angular-'));
  try {
    const dependencies = Object.fromEntries(angular.map((name) => ['@angular/' + name, framework]));
    for (const name of ['marked', 'oidc-client-ts', 'rxjs'])
      dependencies[name] = devDependencies[name];
    for (const name of ['design', 'platform']) {
      const file = `jagveerllc-${name}-${version}.tgz`;
      copyFileSync(join(root, 'artifacts', file), join(cwd, file));
      dependencies['@jagveerllc/' + name] = 'file:./' + file;
    }
    const manifest = { name: 'isolated-consumer', version: '1.0.0', private: true, dependencies };
    writeFileSync(join(cwd, 'package.json'), JSON.stringify(manifest));
    writeFileSync(join(cwd, 'probe.mjs'), probe);
    const options = { cwd, stdio: 'inherit' };
    execFileSync(
      'npm',
      [
        'install',
        '--prefer-offline',
        '--ignore-scripts',
        '--strict-peer-deps',
        '--no-legacy-peer-deps',
        '--no-audit',
        '--no-fund',
      ],
      options
    );
    execFileSync(process.execPath, ['probe.mjs'], options);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
