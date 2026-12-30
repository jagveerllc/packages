import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import { reviewManifest } from '../tools/administration-manifest.mjs';

const file = (name) => readFileSync(new URL('../contracts/' + name, import.meta.url));
const bytes = file('administration-manifest-v1.json');
const manifest = JSON.parse(bytes);
const { discover, list, execute } = JSON.parse(file('administration-v1.json'));
const schema = JSON.parse(file('administration-manifest-v1.schema.json'));
const validator = new Ajv2020({ strict: true, strictRequired: false, ownProperties: true });
validator.addSchema(schema);
const check = (name, value) => validator.validate(schema.$id + '#/$defs/' + name, value);

test('the signed claims bind list and change to the exact approved manifest', () => {
  const digest = reviewManifest(bytes, 'gallery');
  const [resource] = manifest.resources;
  for (const { claims } of [discover, list, execute]) {
    assert.equal(check('delegation', claims), true);
    assert.equal(claims.instance, manifest.instanceId);
    assert.equal(claims.aud, 'administration:' + manifest.instanceId);
    assert.equal(claims.iat, claims.nbf);
    assert.equal(claims.exp - claims.iat, 45);
  }
  assert.equal(discover.claims.capability, 'manifest');
  assert.equal(list.claims.capability, resource.id + '.read');
  assert.equal(execute.claims.capability, resource.id + '.' + resource.actions[0].id);
  for (const { claims } of [list, execute]) {
    assert.equal(claims.manifest_sha256, digest);
    const { manifest_sha256, ...missing } = claims;
    assert.equal(check('delegation', missing), false);
    assert.equal(check('delegation', { ...claims, manifest_sha256: 'abc' }), false);
  }
  assert.throws(() => reviewManifest(Buffer.concat([bytes, Buffer.from('\n')]), 'gallery', digest));
  assert.throws(() => reviewManifest(bytes, 'elsewhere'));
  assert.equal(reviewManifest(bytes, 'gallery', digest), digest);
});

test('the command and receipt refer to one offered action and one item revision', () => {
  assert.equal(check('itemPage', list.response), true);
  assert.equal(check('change', execute.request), true);
  assert.equal(check('receipt', execute.response), true);
  const [row] = list.response.items;
  const [resource] = manifest.resources;
  assert.deepEqual(Object.keys(row.values).sort(), resource.columns.map((c) => c.key).sort());
  assert.deepEqual(row.actions, [resource.actions[0].id]);
  assert.equal(execute.request.itemId, row.id);
  assert.equal(execute.request.revision, row.revision);
  assert.ok(!resource.actions[0].requiresReason || execute.request.reason.trim());
  const hash = createHash('sha256').update(JSON.stringify(execute.request)).digest('hex');
  assert.equal(execute.claims.body_sha256, hash);
  assert.equal(execute.claims.request_id, execute.request.requestId);
  assert.equal(execute.response.requestId, execute.request.requestId);
  assert.notEqual(execute.response.revision, row.revision);
  for (const key of ['request_id', 'body_sha256']) {
    const missing = { ...execute.claims };
    delete missing[key];
    assert.equal(check('delegation', missing), false);
  }
  assert.equal(
    check('delegation', { ...list.claims, request_id: execute.request.requestId }),
    false
  );
  assert.equal(check('change', { ...execute.request, reason: 'a'.repeat(501) }), false);
  assert.equal(check('receipt', { ...execute.response, status: 'pending' }), false);
  assert.equal(check('itemPage', { items: Array(101).fill(row), nextCursor: null }), false);
});

test('the registry refuses ambiguous, unsafe and unsupported manifest content', () => {
  for (const change of [
    (m) => (m.version = 2),
    (m) => (m.instanceId = '../other'),
    (m) => (m.resources = []),
    (m, r) => m.resources.push({ ...r, label: 'Other' }),
    (_, r) => (r.path = '/elsewhere'),
    (_, r) => (r.id = 'wrong/name'),
    (_, r) => (r.columns = []),
    (_, r) => (r.columns[0].key = 'constructor'),
    (_, r) => r.columns.push({ ...r.columns[0], label: 'Other' }),
    (_, r) => (r.actions[0].id = 'read'),
    (_, r) => (r.actions[0].requiresReason = 'true'),
    (_, r) => r.actions.push({ ...r.actions[0], label: 'Other' }),
    (_, r) => (r.label = '   '),
    (_, r) => (r.label = '\ud800'),
    (_, r) => (r.label = '🌍'.repeat(51)),
    (_, r) => (r.description = 'bad\u0000value'),
  ]) {
    const candidate = structuredClone(manifest);
    change(candidate, candidate.resources[0]);
    assert.throws(
      () => reviewManifest(Buffer.from(JSON.stringify(candidate)), 'gallery'),
      String(change)
    );
  }
  for (const literal of ['1.0', '1e0']) {
    const version = bytes.toString().replace('"version":1', '"version":' + literal);
    assert.throws(() => reviewManifest(Buffer.from(version), 'gallery'), /integer/);
  }
  const duplicate = bytes.toString().replace('"version":1', '"versi\\u006fn":1,"version":1');
  assert.throws(() => reviewManifest(Buffer.from(duplicate), 'gallery'), /Duplicate/);
  assert.throws(() => reviewManifest(Buffer.alloc(512 * 1024 + 1), 'gallery'), /512/);
  assert.throws(() => reviewManifest(Buffer.from([255]), 'gallery'));
});

test('a manifest may say how the console arranges a resource, in fixed words only', () => {
  const plain = structuredClone(manifest);
  for (const resource of plain.resources) {
    delete resource.group;
    delete resource.views;
    for (const action of resource.actions) delete action.kind;
    for (const column of resource.columns) delete column.type;
  }
  assert.match(reviewManifest(Buffer.from(JSON.stringify(plain)), 'gallery'), /^[a-f0-9]{64}$/);
  for (const change of [
    (r) => (r.group = ' '),
    (r) => (r.group = '🌍'.repeat(51)),
    (r) => (r.views = []),
    (r) => (r.views = [r.views[0]]),
    (r) => (r.views[1].id = r.views[0].id),
    (r) => (r.views[0].id = 'no/path'),
    (r) => (r.views[0].query = 'state=waiting'),
    (r) => (r.views[0].queue = 'yes'),
    (r) => (r.columns[1].type = 'html'),
    (r) => (r.actions[0].kind = 'danger'),
  ]) {
    const candidate = structuredClone(manifest);
    change(candidate.resources[0]);
    assert.throws(
      () => reviewManifest(Buffer.from(JSON.stringify(candidate)), 'gallery'),
      String(change)
    );
  }
});

test('operator forms accept only bounded unique fields and known types', () => {
  const form = structuredClone(manifest);
  const action = form.resources[0].actions[0];
  const when = {
    key: 'starts',
    label: 'Start time',
    type: 'datetime',
    required: true,
    maxLength: 35,
  };
  const text = {
    key: 'description',
    label: 'Description',
    type: 'textarea',
    required: true,
    maxLength: 2000,
  };
  function checkFields(fields) {
    action.fields = fields;
    return reviewManifest(Buffer.from(JSON.stringify(form)), 'gallery');
  }
  assert.match(checkFields([text, when]), /^[a-f0-9]{64}$/);
  for (const bad of [
    [],
    [text, text],
    [{ ...when, maxLength: 5 }],
    [{ ...text, type: 'html' }],
    [text, { ...text, key: 'other' }, when],
    [{ ...text, key: 'constructor' }],
  ]) {
    assert.throws(() => checkFields(bad));
  }
  assert.equal(check('change', { ...execute.request, values: { description: 'Weekly' } }), true);
  assert.equal(check('change', { ...execute.request, values: { description: ['nested'] } }), false);
});
