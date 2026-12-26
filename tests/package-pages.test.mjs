import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test("the platform's page on npmjs.com names every entry point", () => {
  const cwd = new URL('../packages/platform/', import.meta.url);
  const entries = globSync('*/ng-package.json', { cwd }).map((file) => '/' + file.split('/')[0]);
  const named = [...read('packages/platform/README.md').matchAll(/^\| `(\/[\w-]+)`/gm)].map(
    (row) => row[1]
  );
  assert.deepEqual(named.sort(), entries.sort());
});

test('the platform has the NOTICE of this repository', () => {
  assert.equal(read('packages/platform/NOTICE'), read('NOTICE'));
});
