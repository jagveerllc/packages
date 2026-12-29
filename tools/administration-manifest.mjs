// Offline review of provider-supplied bytes. Never fetch a manifest or compile a provider's schema.
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';

const schema = JSON.parse(
  readFileSync(new URL('../contracts/administration-manifest-v1.schema.json', import.meta.url))
);
const validator = new Ajv2020({ strict: true, strictRequired: false, ownProperties: true });
const valid = validator.compile(schema);

function unique(items, key) {
  if (new Set(items.map((item) => item[key])).size !== items.length)
    throw new Error('Duplicate identifier within a collection');
}

// JSON.parse accepts duplicate names. Walk the tokens of the already well-formed input,
// accounting for equivalent escape spellings, and keep names local to each object.
function parse(bytes) {
  if (bytes.byteLength > 512 * 1024) throw new Error('Manifest exceeds 512 KiB');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const data = JSON.parse(text, (key, value, context) => {
    if (key === 'version' && context.source !== '1') throw new Error('Expected integer version 1');
    if (typeof value === 'string' && !value.isWellFormed()) throw new Error('Invalid Unicode');
    return value;
  });
  const scopes = [];
  for (const [token, name] of text.matchAll(/("(?:[^"\\]|\\.)*")\s*:|"(?:[^"\\]|\\.)*"|[{}]/g)) {
    if (token === '{') scopes.push(new Set());
    else if (token === '}') scopes.pop();
    else if (name) {
      const key = JSON.parse(name);
      if (scopes.at(-1).has(key)) throw new Error('Duplicate JSON property');
      scopes.at(-1).add(key);
    }
  }
  return data;
}

export function reviewManifest(bytes, instance, expected) {
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (expected !== undefined && expected.toLowerCase() !== digest)
    throw new Error('Manifest digest differs from registration');
  const data = parse(bytes);
  if (!valid(data) || data.instanceId !== instance) throw new Error('Invalid manifest or instance');
  unique(data.resources, 'id');
  for (const resource of data.resources) {
    unique(resource.columns, 'key');
    unique(resource.actions, 'id');
    unique(resource.views ?? [], 'id');
    for (const action of resource.actions) {
      if (!action.fields) continue;
      unique(action.fields, 'key');
      if (
        action.fields.some(
          (f) => f.label.length > 100 || (f.type === 'datetime' && f.maxLength !== 35)
        ) ||
        action.fields.reduce((n, f) => n + f.maxLength, 0) > 4000
      )
        throw new Error('Unsupported form bounds');
    }
    // JSON Schema counts code points. The service also bounds .NET string lengths (UTF-16).
    for (const entry of [
      resource,
      ...resource.columns,
      ...resource.actions,
      ...(resource.views ?? []),
    ]) {
      if (entry.label.length > 100 || entry.group?.length > 100 || entry.description?.length > 500)
        throw new Error('Provider text exceeds its UTF-16 limit');
    }
  }
  return digest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [instance, path, pin, ...extra] = process.argv.slice(2);
  if (!instance || !path || extra.length) {
    console.error('Usage: node tools/administration-manifest.mjs INSTANCE FILE [SHA256]');
    process.exitCode = 2;
  } else {
    try {
      const source = statSync(path);
      if (!source.isFile() || source.size > 512 * 1024) throw new Error('Invalid file');
      console.log(reviewManifest(readFileSync(path), instance, pin));
    } catch {
      console.error('Could not verify the manifest, instance and expected digest.');
      process.exitCode = 1;
    }
  }
}
