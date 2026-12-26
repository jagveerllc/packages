// Run after tests/install-packed.mjs to compare the actual package surface.
import { readFileSync, writeFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import ts from 'typescript';

const read = (path) =>
  readFileSync(new URL('../tests/node_modules/@jagveerllc/' + path, import.meta.url), 'utf8');
const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });

function declarations(path) {
  const source = ts.createSourceFile(path, read('platform/' + path), ts.ScriptTarget.Latest, true);
  assert.equal(source.parseDiagnostics.length, 0, 'Invalid declarations for ' + path);
  // Retain Angular selectors, inputs, outputs and standalone metadata. Generated
  // factory parameter types and private implementation fields are not public API.
  const statements = source.statements.map((s) => {
    if (!ts.isClassDeclaration(s)) return s;
    const members = s.members.filter(
      (m) =>
        !m.modifiers?.some((x) => x.kind === ts.SyntaxKind.PrivateKeyword) &&
        m.name?.getText(source) !== 'ɵfac' &&
        !(m.name && ts.isPrivateIdentifier(m.name))
    );
    return ts.factory.updateClassDeclaration(
      s,
      s.modifiers,
      s.name,
      s.typeParameters,
      s.heritageClauses,
      members
    );
  });
  return printer.printFile(ts.factory.updateSourceFile(source, statements)).trimEnd();
}

const design = JSON.parse(read('design/package.json'));
const tokens = JSON.parse(read('design/tokens.json'));
const platform = JSON.parse(read('platform/package.json'));
const parts = [
  '@jagveerllc/design',
  ...Object.keys(design.exports)
    .sort()
    .map((entry) => entry + ' -> ' + design.exports[entry]),
  ...Object.keys(tokens)
    .sort()
    .map((name) => '--jv-' + name + ': ' + tokens[name]),
];
for (const entry of Object.keys(platform.exports).sort()) {
  if (entry === './package.json') continue;
  const { types } = platform.exports[entry];
  assert.match(types, /^\.\/types\/[\w-]+\.d\.ts$/);
  parts.push('', '@jagveerllc/platform' + entry.slice(1), declarations(types));
}
const snapshot = new URL('../tests/browser-api.txt', import.meta.url);
const actual = parts.join('\n') + '\n';
if (process.argv[2] === '--update') {
  writeFileSync(snapshot, actual);
} else {
  const expected = readFileSync(snapshot, 'utf8').replaceAll('\r\n', '\n');
  if (expected !== actual) {
    const lines = actual.split('\n');
    const index = expected.split('\n').findIndex((line, i) => line !== lines[i]);
    throw new Error(
      'Browser API changed near line ' +
        (index + 1) +
        '. Inspect the diff with node tools/browser-api.mjs --update and git diff tests/browser-api.txt'
    );
  }
  console.log('Packed browser API matches reviewed declarations and design tokens');
}
