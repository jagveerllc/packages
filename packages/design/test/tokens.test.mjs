import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const read = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const tokens = JSON.parse(read('tokens.json'));
const css = read('tokens.css');

test('CSS and machine-readable tokens agree, including typography and control metrics', () => {
  const entries = [...css.matchAll(/^\s*--jv-([\w-]+): ([^;]+);/gm)].map(([, k, v]) => [k, v]);
  assert.equal(entries.length, new Set(entries.map(([k]) => k)).size);
  assert.deepEqual(Object.fromEntries(entries), tokens);
  for (const key of [
    'font-sans',
    'font-display',
    'font-mono',
    'focus-offset',
    'radius-control',
    'transition',
  ]) {
    assert.ok(tokens[key], key);
  }
});

test('framework-neutral imports stay independent and every required alias has a default', () => {
  for (const file of ['tokens.css', 'controls.css', 'instance.css']) {
    assert.doesNotMatch(read(file), /@(?:theme|utility|apply|tailwind|source)\b/);
    assert.doesNotMatch(read(file), /https?:|url\(/i);
  }
  for (const file of ['controls.css', 'tailwind.css']) {
    const sheet = read(file);
    assert.match(sheet, /@import '\.\/tokens\.css';/);
    for (const [, key] of sheet.matchAll(/var\(--jv-([\w-]+)\)/g)) {
      assert.ok(Object.hasOwn(tokens, key), file + ' needs a default for ' + key);
    }
  }
});

test('control behavior is scoped and handles keyboard, high contrast and reduced motion', () => {
  const controls = read('controls.css');
  assert.doesNotMatch(controls, /^(?:html|body|button|a|:root|\*|\.btn|\.nav-link)\b/m);
  assert.match(controls, /\[data-jv-focus\].*:focus-visible/);
  assert.match(controls, /\[data-jv-controls\].*\.btn-primary/);
  assert.match(controls, /\[data-jv-controls\].*\.nav-link/);
  assert.match(controls, /forced-colors: active/);
  assert.match(controls, /prefers-reduced-motion: reduce/);
  assert.match(controls, /\[data-jv-motion\]/);
});

function luminance(hex) {
  assert.match(hex, /^#[a-f0-9]{6}$/i);
  return [0.2126, 0.7152, 0.0722].reduce((sum, weight, channel) => {
    const c = parseInt(hex.slice(1 + 2 * channel, 3 + 2 * channel), 16) / 255;
    return sum + weight * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0);
}

test('the unchecked switch uses an AA foreground and print overrides instance themes', () => {
  const sheet = read('tailwind.css');
  assert.match(sheet, /@utility switch \{[^}]*print-color-adjust: exact;[^}]*border-fg-3\b/);
  assert.match(sheet, /@media print \{[^}]*html:root\[data-theme\]/);
});

test('normal text and status foregrounds meet AA contrast on the darkest and lightest panels', () => {
  for (const surface of ['canvas', 'surface-3']) {
    for (const fg of [
      'fg',
      'fg-2',
      'fg-3',
      'fg-4',
      'success-fg',
      'warning-fg',
      'danger-fg',
      'info-fg',
    ]) {
      const ratio = (luminance(tokens[fg]) + 0.05) / (luminance(tokens[surface]) + 0.05);
      assert.ok(ratio >= 4.5, fg + ' against ' + surface + ' measured ' + ratio);
    }
  }
});

test('light text meets AA contrast on every light surface', () => {
  const block = read('instance.css').match(/^:root\[data-theme='light'\] \{([^}]+)\}/m)[1];
  const light = Object.fromEntries(
    [...block.matchAll(/--color-([\w-]+): (#[a-f0-9]{6});/g)].map(([, k, v]) => [k, v])
  );
  for (const surface of ['canvas', 'surface', 'surface-2', 'surface-3']) {
    for (const fg of [
      'fg',
      'fg-2',
      'fg-3',
      'fg-4',
      'success-fg',
      'warning-fg',
      'danger-fg',
      'info-fg',
    ]) {
      const ratio = (luminance(light[surface]) + 0.05) / (luminance(light[fg]) + 0.05);
      assert.ok(ratio >= 4.5, fg + ' against ' + surface + ' measured ' + ratio);
    }
  }
});

test('the edge of a field keeps 3:1 against every surface of its theme, and fields use it', () => {
  const block = read('instance.css').match(/^:root\[data-theme='light'\] \{([^}]+)\}/m)[1];
  const light = Object.fromEntries(
    [...block.matchAll(/--color-([\w-]+): (#[a-f0-9]{6});/g)].map(([, k, v]) => [k, v])
  );
  for (const theme of [tokens, light]) {
    for (const surface of ['canvas', 'surface', 'surface-2', 'surface-3']) {
      const [low, high] = [luminance(theme[surface]), luminance(theme['line-field'])].sort(
        (a, b) => a - b
      );
      const ratio = (high + 0.05) / (low + 0.05);
      assert.ok(ratio >= 3, 'line-field against ' + surface + ' measured ' + ratio);
    }
  }
  assert.match(read('tailwind.css'), /@utility input \{\s*@apply [^;]*\bborder-line-field\b/);
});

test('data colours keep 3:1 against every surface of their theme', () => {
  const block = read('instance.css').match(/^:root\[data-theme='light'\] \{([^}]+)\}/m)[1];
  const light = Object.fromEntries(
    [...block.matchAll(/--color-([\w-]+): (#[a-f0-9]{6});/g)].map(([, k, v]) => [k, v])
  );
  for (const [theme, surfaces] of [
    [tokens, ['canvas', 'surface-2']],
    [light, ['canvas', 'surface']],
  ]) {
    for (const surface of surfaces) {
      for (let slot = 1; slot <= 6; slot++) {
        const [low, high] = [luminance(theme[surface]), luminance(theme['data-' + slot])].sort(
          (a, b) => a - b
        );
        assert.ok((high + 0.05) / (low + 0.05) >= 3, `data-${slot} against ${surface}`);
      }
    }
  }
});
