import assert from 'node:assert/strict';
import { createHash, createPublicKey, createVerify, randomBytes } from 'node:crypto';
import http from 'node:http';
import { test } from 'node:test';
import { createApp } from '../packages/platform/test-accounts/src/app.mjs';

const PUBLIC = 'http://accounts.localhost:8080';
const BACK = 'http://localhost:4200/auth/callback';
const claims = (jwt) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url'));

/** The stand-in on a free port, with helpers for its test API and its service API. */
async function start(t, settings = {}) {
  const server = http.createServer(
    createApp({
      url: PUBLIC,
      features: ['agent_members', 'ai'],
      limits: { members: 5, spaces: null },
      ...settings,
    })
  );
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close().closeAllConnections());
  const url = `http://127.0.0.1:${server.address().port}`;
  const app = settings.app ?? 'caxadia';
  const send = async (method, path, body, headers = {}) => {
    const response = await fetch(url + path, {
      method,
      redirect: 'manual',
      headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers },
      body: body && JSON.stringify(body),
    });
    const text = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      type: response.headers.get('content-type'),
      body: text && !text.startsWith('<') ? JSON.parse(text) : text,
    };
  };
  const form = (values, headers = {}) =>
    fetch(`${url}/token`, { method: 'POST', body: new URLSearchParams(values), headers }).then(
      async (r) => ({ status: r.status, body: await r.json() })
    );
  const granted = await form({
    grant_type: 'client_credentials',
    client_id: `${app}-service`,
    client_secret: 'test-only',
  });
  const v1 = (method, path, body) =>
    send(method, `/v1${path}`, body, { Authorization: `Bearer ${granted.body.access_token}` });
  const made = async (path, body) => {
    const reply = await send('POST', `/test${path}`, body);
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    return reply.body;
  };
  return { url, send, form, v1, made, service: granted.body.access_token };
}

/** Signs in as a browser would and returns the callback's address, the verifier and the session cookie. */
async function signIn({ send, url }, username, { cookie, prompt, challenge } = {}) {
  const verifier = randomBytes(32).toString('base64url');
  const query = new URLSearchParams({
    client_id: 'caxadia',
    redirect_uri: BACK,
    response_type: 'code',
    scope: 'openid',
    state: 'st',
    nonce: 'no',
    code_challenge: challenge ?? createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    ...(prompt && { prompt }),
  });
  const page = await send('GET', `/authorize?${query}`, undefined, cookie ? { cookie } : {});
  if (page.status === 303) return { back: new URL(page.headers.get('location')), verifier, cookie };
  assert.equal(page.status, 200);
  assert.match(page.body, /<form method="post" action="\/authorize\?/);
  const posted = await fetch(`${url}/authorize?${query}`, {
    method: 'POST',
    redirect: 'manual',
    body: new URLSearchParams({ username }),
  });
  assert.equal(posted.status, 303);
  return {
    back: new URL(posted.headers.get('location')),
    verifier,
    cookie: posted.headers.get('set-cookie').split(';')[0],
  };
}
const redeem = ({ form }, { back, verifier }) =>
  form({
    grant_type: 'authorization_code',
    client_id: 'caxadia',
    code: back.searchParams.get('code'),
    redirect_uri: BACK,
    code_verifier: verifier,
  });

test('the browser keeps the public address, the server the one it asked', async (t) => {
  const { url, send } = await start(t);
  const { body } = await send('GET', '/.well-known/openid-configuration');
  assert.equal(body.issuer, PUBLIC);
  assert.equal(body.authorization_endpoint, `${PUBLIC}/authorize`);
  assert.equal(body.token_endpoint, `${url}/token`);
  assert.equal(body.jwks_uri, `${url}/jwks`);
});

test('a sign-in gives signed tokens with the person and their workspaces', async (t) => {
  const it = await start(t);
  const first = await signIn(it, 'Alice');
  assert.equal(first.back.searchParams.get('state'), 'st');
  const { status, body } = await redeem(it, first);
  assert.equal(status, 200);

  const [head, payload, signature] = body.access_token.split('.');
  const { keys } = (await it.send('GET', '/jwks')).body;
  assert.equal(JSON.parse(Buffer.from(head, 'base64url')).kid, keys[0].kid);
  assert.ok(
    createVerify('RSA-SHA256')
      .update(`${head}.${payload}`)
      .verify(createPublicKey({ key: keys[0], format: 'jwk' }), signature, 'base64url')
  );

  const access = claims(body.access_token);
  assert.deepEqual(
    [access.iss, access.aud, access.azp, access.typ, access.name, access.caxadia_actor],
    [PUBLIC, 'caxadia', 'caxadia', 'Bearer', 'Alice', 'human']
  );
  assert.equal(access.workspaces.length, 1);
  assert.deepEqual(access.workspaces[0].products, {
    caxadia: { tier: 'free', features: ['agent_members', 'ai'], limits: {}, unlimited: ['spaces'] },
  });
  const id = claims(body.id_token);
  assert.deepEqual(
    [id.typ, id.nonce, id.email, id.sub],
    ['ID', 'no', 'alice@example.test', access.sub]
  );
  assert.equal(id.workspaces, undefined);

  // The code and each refresh token work once.
  assert.equal((await redeem(it, first)).body.error, 'invalid_grant');
  const again = await it.form({
    grant_type: 'refresh_token',
    client_id: 'caxadia',
    refresh_token: body.refresh_token,
  });
  assert.equal(claims(again.body.access_token).sub, access.sub);
  assert.equal(
    (
      await it.form({
        grant_type: 'refresh_token',
        client_id: 'caxadia',
        refresh_token: body.refresh_token,
      })
    ).body.error,
    'invalid_grant'
  );

  // The session signs in the next app page without asking; signing out ends it for good.
  const second = await signIn(it, 'nobody', { cookie: first.cookie });
  assert.equal(claims((await redeem(it, second)).body.id_token).sub, access.sub);
  const out = await it.send(
    'GET',
    `/logout?${new URLSearchParams({ post_logout_redirect_uri: 'http://localhost:4200/', state: 'x' })}`,
    undefined,
    { cookie: first.cookie }
  );
  assert.equal(out.headers.get('location'), 'http://localhost:4200/?state=x');
  assert.equal(
    (
      await it.form({
        grant_type: 'refresh_token',
        client_id: 'caxadia',
        refresh_token: again.body.refresh_token,
      })
    ).body.error,
    'invalid_grant'
  );
  assert.equal(
    (await signIn(it, '', { cookie: first.cookie, prompt: 'none' })).back.searchParams.get('error'),
    'login_required'
  );
});

test('a sign-in needs PKCE, the app and an address on this machine', async (t) => {
  const it = await start(t);
  const wrong = await signIn(it, 'alice', { challenge: 'x'.repeat(43) });
  assert.equal((await redeem(it, wrong)).body.error, 'invalid_grant');
  const query = {
    client_id: 'caxadia',
    redirect_uri: BACK,
    response_type: 'code',
    code_challenge: 'x',
    code_challenge_method: 'S256',
  };
  for (const change of [
    { client_id: 'other' },
    { redirect_uri: 'https://example.org/' },
    { redirect_uri: 'http://localhost.example.org/' },
    { code_challenge_method: 'plain' },
    { response_type: 'token' },
  ])
    assert.equal(
      (await it.send('GET', `/authorize?${new URLSearchParams({ ...query, ...change })}`)).status,
      400,
      JSON.stringify(change)
    );
});

test("the service API takes only the app's service client", async (t) => {
  const it = await start(t, { app: 'arxtic' });
  assert.equal(
    (
      await it.form({
        grant_type: 'client_credentials',
        client_id: 'arxtic-service',
        client_secret: 'wrong',
      })
    ).status,
    401
  );
  const basic = `Basic ${Buffer.from('arxtic-service:test-only').toString('base64')}`;
  assert.equal(
    (await it.form({ grant_type: 'client_credentials' }, { Authorization: basic })).status,
    200
  );
  const refused = await it.send('GET', '/v1/account-deletions');
  assert.deepEqual(
    [refused.status, refused.type, refused.body.code, refused.body.type],
    [401, 'application/problem+json', 'unauthorized', `${PUBLIC}/problems/unauthorized`]
  );
  const { tokens: _, ...alice } = await it.made('/people', { username: 'alice' });
  const user = (await it.send('POST', '/test/people/alice/tokens')).body.access_token;
  assert.equal(
    (await it.send('GET', '/v1/account-deletions', undefined, { Authorization: `Bearer ${user}` }))
      .status,
    401
  );
  assert.equal(
    (await it.v1('GET', `/accounts/${alice.sub}/workspaces?product=caxadia`)).body.code,
    'product-mismatch'
  );
  assert.equal(claims(user).caxadia_actor, undefined);
});

test('every change of a plan or name raises v, and tokens, claims and states agree', async (t) => {
  const it = await start(t);
  const alice = await it.made('/people', { username: 'alice' });
  await it.made('/people', { username: 'bob' });
  const team = await it.made('/teams', {
    name: 'Acme',
    owner: 'alice',
    members: { bob: 'viewer' },
  });
  assert.deepEqual(
    [team.slug, team.v, Object.values(team.members)],
    ['acme', 1, ['owner', 'viewer']]
  );
  assert.equal(
    (await it.send('POST', '/test/teams', { name: 'Acme', owner: 'bob' })).body.code,
    'handle-taken'
  );

  await it.send('PATCH', `/test/workspaces/${team.id}`, {
    tier: 'team',
    seats: 2,
    limits: { members: 3 },
    name: 'Acme Labs',
  });
  await it.send('PUT', `/test/workspaces/${team.id}/members/bob`, { role: 'admin' });
  const { body } = await it.v1('GET', `/accounts/${alice.sub}/workspaces?product=caxadia`);
  assert.deepEqual(
    body.workspaces.map((w) => [w.kind, w.name, w.role, w.v, w.validUntil]),
    [
      ['personal', 'Personal', 'owner', 1, null],
      ['team', 'Acme Labs', 'owner', 2, null],
    ]
  );
  assert.deepEqual(body.workspaces[1].products.caxadia, {
    tier: 'team',
    features: ['agent_members', 'ai'],
    limits: { members: 3 },
    unlimited: [],
  });
  const token = claims((await it.send('POST', '/test/people/alice/tokens')).body.access_token);
  assert.deepEqual(
    token.workspaces,
    body.workspaces.map(({ validUntil: _, ...entry }) => entry)
  );
  const states = (
    await it.v1('POST', '/workspaces/state', {
      product: 'caxadia',
      workspaceIds: [team.id, 'ws_none', team.id],
    })
  ).body;
  assert.deepEqual([states.workspaces.length, states.missing], [1, ['ws_none']]);
  const own = body.workspaces[0];
  const state = (await it.v1('GET', `/workspaces/${own.id}?product=caxadia`)).body;
  const { limits, unlimited } = own.products.caxadia;
  assert.deepEqual([state.limits, state.unlimited], [limits, unlimited]);
  assert.deepEqual([limits, unlimited], [{}, ['spaces']]);
  assert.deepEqual(
    [states.workspaces[0].v, states.workspaces[0].seats, states.workspaces[0].members],
    [2, { used: 2, max: 2 }, { count: 2, max: 3 }]
  );

  await it.send('PUT', `/test/workspaces/${team.id}/members/bob`, { role: 'owner' });
  assert.equal((await it.send('DELETE', `/test/workspaces/${team.id}/members/alice`)).status, 200);
  assert.equal(
    (await it.send('DELETE', `/test/workspaces/${team.id}/members/bob`)).body.code,
    'last-owner'
  );
  await it.send('DELETE', `/test/workspaces/${team.id}`);
  const gone = (await it.v1('GET', `/workspaces/${team.id}?product=caxadia`)).body;
  assert.deepEqual(
    [gone.deleted, gone.v, gone.tier, gone.features, gone.seats],
    [true, 3, 'free', [], { used: 0, max: null }]
  );
});

test('agents are made once, take seats and need an Owner or Admin', async (t) => {
  const it = await start(t);
  const alice = await it.made('/people', { username: 'alice' });
  const bob = await it.made('/people', { username: 'bob' });
  const team = await it.made('/teams', {
    name: 'Acme',
    owner: 'alice',
    members: { bob: 'member' },
  });
  await it.send('PATCH', `/test/workspaces/${team.id}`, { tier: 'team', seats: 3 });
  const add = (agentRef, more = {}) =>
    it.v1('POST', `/workspaces/${team.id}/agents`, {
      product: 'caxadia',
      actorSub: alice.sub,
      agentRef,
      name: 'Scout',
      ...more,
    });
  const first = await add('a1');
  assert.deepEqual([first.status, first.body.seats], [201, { used: 3, max: 3 }]);
  assert.deepEqual(
    [(await add('a1', { name: 'Other' })).status, (await add('a1')).body.agent],
    [200, first.body.agent]
  );
  assert.equal((await add('a2')).body.code, 'seat-limit');
  const viewer = (await add('a2', { role: 'viewer' })).body.agent;
  assert.equal((await add('a3', { actorSub: bob.sub })).body.code, 'role-not-allowed');
  const agent = `/workspaces/${team.id}/agents/${viewer.agentId}`;
  assert.equal(
    (await it.v1('PATCH', agent, { product: 'caxadia', actorSub: alice.sub, role: 'member' })).body
      .code,
    'seat-limit'
  );
  assert.equal(
    (await it.v1('PATCH', agent, { product: 'caxadia', actorSub: alice.sub, name: 'Lookout' })).body
      .agent.name,
    'Lookout'
  );
  for (let i = 0; i < 2; i++)
    assert.equal((await it.v1('DELETE', `${agent}?product=caxadia`)).status, 204);
  await it.send('PATCH', `/test/workspaces/${team.id}`, { features: [] });
  assert.equal((await add('a4')).status, 402);
  assert.equal(
    (
      await it.v1('POST', `/workspaces/${alice.workspaces[0].id}/agents`, {
        product: 'caxadia',
        actorSub: alice.sub,
        agentRef: 'x',
        name: 'X',
      })
    ).body.code,
    'team-only'
  );
});

test('usage is held, charged once and refused when nothing is left', async (t) => {
  const it = await start(t);
  const {
    sub,
    workspaces: [{ id: workspaceId }],
  } = await it.made('/people', { username: 'alice' });
  await it.send('PATCH', `/test/workspaces/${workspaceId}`, { usage: 100 });
  const body = {
    workspaceId,
    product: 'caxadia',
    accountSub: sub,
    meter: 'ai_tokens',
    quantity: 80,
    idempotencyKey: 'k1',
  };
  const hold = await it.v1('POST', '/usage/reservations', body);
  assert.equal(hold.status, 201);
  assert.equal(
    (await it.v1('POST', '/usage/reservations', body)).body.reservationId,
    hold.body.reservationId
  );
  assert.equal(
    (await it.v1('POST', '/usage/reservations', { ...body, quantity: 1 })).body.code,
    'idempotency-key-reused'
  );
  const refused = await it.v1('POST', '/usage/reservations', { ...body, idempotencyKey: 'k2' });
  assert.deepEqual(
    [refused.status, refused.body.code, Object.keys(refused.body.links)],
    [402, 'usage-limit', ['usage', 'upgrade']]
  );

  const path = `/usage/reservations/${hold.body.reservationId}`;
  assert.equal((await it.v1('POST', `${path}/extend`, { minutes: 15 })).status, 200);
  for (let i = 0; i < 2; i++)
    assert.deepEqual((await it.v1('POST', `${path}/commit`, { quantity: 90 })).body, {
      chargedUsd: '0.000180',
    });
  assert.equal(
    (await it.v1('POST', `${path}/commit`, { quantity: 91 })).body.code,
    'reservation-committed'
  );
  assert.equal((await it.v1('POST', `${path}/release`)).body.code, 'reservation-committed');
  assert.equal(
    (await it.v1('POST', `${path}/extend`, { minutes: 1 })).body.code,
    'reservation-committed'
  );
  assert.equal((await it.send('GET', `/test/workspaces/${workspaceId}`)).body.usage, 10);
  assert.equal(
    (await it.v1('POST', '/usage/reservations', { ...body, meter: 'tokens', idempotencyKey: 'k4' }))
      .body.code,
    'unknown-meter'
  );

  await it.send('PATCH', `/test/workspaces/${workspaceId}`, { usage: null });
  await it.send('PUT', '/test/usage/release-next', { times: 1 });
  const lost = await it.v1('POST', '/usage/reservations', { ...body, idempotencyKey: 'k5' });
  assert.equal(
    (await it.v1('POST', `/usage/reservations/${lost.body.reservationId}/commit`, { quantity: 1 }))
      .body.code,
    'reservation-released'
  );
  assert.deepEqual(
    (await it.send('GET', '/test/usage')).body.map((u) => [u.key, u.state, u.used]),
    [
      ['k1', 'committed', 90],
      ['k5', 'released', null],
    ]
  );
});

test('email follows what the person chose and is sent once', async (t) => {
  const it = await start(t);
  const { sub } = await it.made('/people', { username: 'alice' });
  const email = (more = {}) =>
    it.v1('POST', '/emails', {
      product: 'caxadia',
      accountSub: sub,
      kind: 'activity',
      subject: 'Bob replied',
      idempotencyKey: 'e1',
      ...more,
    });
  for (let i = 0; i < 2; i++)
    assert.deepEqual([(await email()).status, (await email()).body], [202, { status: 'queued' }]);
  assert.deepEqual((await email({ kind: 'digest', idempotencyKey: 'e2' })).body, {
    status: 'skipped',
    reason: 'turned-off',
  });
  assert.deepEqual((await email({ accountSub: 'nobody' })).body.reason, 'unknown-account');
  assert.equal((await email({ subject: 'two\nlines' })).body.code, 'validation');
  assert.equal((await email({ action: { label: 'Open', url: '/p/1' } })).body.code, 'invalid-link');
  assert.deepEqual(
    (await it.send('GET', '/test/emails')).body.map((e) => [e.to, e.subject]),
    [['alice@example.test', 'Bob replied']]
  );

  const invitation = (more = {}) =>
    it.v1('POST', '/emails/invitations', {
      product: 'caxadia',
      fromSub: sub,
      address: 'guest@example.test',
      title: 'Launch plan',
      url: 'https://app.example.test/shared/1',
      idempotencyKey: 'i1',
      ...more,
    });
  for (let i = 0; i < 2; i++) assert.deepEqual((await invitation()).body, { status: 'queued' });
  assert.equal((await invitation({ fromSub: 'nobody' })).body.reason, 'unknown-account');
  assert.equal((await invitation({ address: 'guest' })).body.code, 'validation');
  assert.equal((await invitation({ url: '/shared/1' })).body.code, 'invalid-link');
  assert.deepEqual(
    (await it.send('GET', '/test/emails')).body.slice(1).map((e) => [e.kind, e.to, e.url]),
    [['invitation', 'guest@example.test', 'https://app.example.test/shared/1']]
  );

  await it.made('/people', { username: 'bob' });
  for (const who of ['alice', 'bob'])
    await it.send('PATCH', `/test/people/${who}`, { digest: 'weekly' });
  const first = (await it.v1('GET', '/digests/recipients?product=caxadia&period=weekly&limit=1'))
    .body;
  const second = (
    await it.v1(
      'GET',
      `/digests/recipients?product=caxadia&period=weekly&limit=1&after=${first.nextCursor}`
    )
  ).body;
  assert.deepEqual(
    [second.nextCursor, new Set([...first.recipients, ...second.recipients]).size],
    [null, 2]
  );
  assert.deepEqual(
    (await it.v1('GET', '/digests/recipients?product=caxadia&period=daily')).body.recipients,
    []
  );
});

test('what a person decided is kept until they delete their account', async (t) => {
  const it = await start(t);
  const { sub } = await it.made('/people', { username: 'alice' });
  const read = async () =>
    (await it.v1('GET', `/accounts/${sub}/settings?product=caxadia`)).body.settings;
  const set = (who, value) =>
    it.v1('PUT', `/accounts/${who}/settings/explore.hidden`, { product: 'caxadia', value });
  assert.deepEqual(await read(), {});
  assert.equal((await set(sub, ['poem'])).status, 204);
  assert.deepEqual(await read(), { 'explore.hidden': ['poem'] });
  assert.equal((await set(sub, null)).body.code, 'validation');
  assert.equal((await set('nobody', [])).body.code, 'account-not-found');
  await it.send('DELETE', '/test/people/alice');
  assert.deepEqual(await read(), {});
});

test('a deleted person is in the feed, cannot refresh, and leaves their Teams to the others', async (t) => {
  const it = await start(t);
  const alice = await it.made('/people', { username: 'alice' });
  await it.made('/people', { username: 'bob' });
  const shared = await it.made('/teams', {
    name: 'Shared',
    owner: 'alice',
    members: { bob: 'member' },
  });
  const own = await it.made('/teams', { name: 'Own', owner: 'alice' });
  const { refresh_token } = (await it.send('POST', '/test/people/alice/tokens')).body;
  assert.equal((await it.send('DELETE', '/test/people/alice')).status, 204);
  const { events, nextCursor } = (await it.v1('GET', '/account-deletions?after=0')).body;
  assert.deepEqual(
    [events.length, events[0].sub, events[0].kind, nextCursor],
    [1, alice.sub, 'account_deleted', events[0].id]
  );
  assert.deepEqual((await it.v1('GET', `/account-deletions?after=${nextCursor}`)).body, {
    events: [],
    nextCursor,
  });
  assert.equal(
    (await it.form({ grant_type: 'refresh_token', client_id: 'caxadia', refresh_token })).body
      .error,
    'invalid_grant'
  );
  assert.deepEqual(
    Object.values((await it.send('GET', `/test/workspaces/${shared.id}`)).body.members),
    ['owner']
  );
  assert.equal((await it.send('GET', `/test/workspaces/${own.id}`)).body.deleted, true);
  assert.equal(alice.sub, 'sub-alice');
  assert.notEqual((await it.made('/people', { username: 'alice' })).sub, alice.sub); // someone else with the same username
  assert.equal(
    (await it.v1('GET', `/accounts/${alice.sub}/workspaces?product=caxadia`)).body.code,
    'account-not-found'
  );
});

test('Ayrport sees who may publish, and each loss once', async (t) => {
  const it = await start(t, { app: 'ayrport', features: ['publish_games'], limits: { games: 3 } });
  const {
    sub,
    workspaces: [{ id }],
  } = await it.made('/people', { username: 'alice' });
  const available = async () =>
    (
      await it.v1('POST', '/entitlements/availability', {
        product: 'ayrport',
        workspaceIds: [id, 'ws_none'],
      })
    ).body;
  assert.deepEqual(
    (
      await it.v1('POST', '/entitlements/workspaces', { product: 'ayrport', accountSub: sub })
    ).body.map((w) => [w.role, w.canPublish]),
    [['owner', true]]
  );
  assert.deepEqual(
    (await available()).map((w) => [w.workspaceState, w.canServe, w.permanent, w.limits]),
    [
      ['active', true, true, { games: 3 }],
      ['unknown', false, false, {}],
    ]
  );
  const resolve = (accountSub) =>
    it.v1('POST', '/entitlements/resolve', {
      product: 'ayrport',
      workspaceId: id,
      accountSub,
      capability: 'publish_games',
    });
  assert.deepEqual(
    [(await resolve(sub)).body.role, (await resolve('other')).status],
    ['owner', 404]
  );
  await it.send('PATCH', `/test/workspaces/${id}`, { suspended: true });
  await it.send('PATCH', `/test/workspaces/${id}`, { features: [] });
  const [now] = await available();
  const { events } = (await it.v1('GET', '/entitlements/events')).body;
  assert.deepEqual(
    [now.workspaceState, now.canServe, events.length, now.endedAt],
    ['suspended', false, 1, null]
  );
  // Only an active workspace says when it lost the right.
  await it.send('PATCH', `/test/workspaces/${id}`, { suspended: false });
  const [back] = await available();
  assert.deepEqual(
    [back.workspaceState, back.canServe, back.endedAt],
    ['active', false, events[0].effectiveAt]
  );
});

test('three reports hide an item until a moderator decides', async (t) => {
  const it = await start(t);
  const people = [];
  for (const username of ['ann', 'ben', 'cat', 'dee'])
    people.push(await it.made('/people', { username }));
  const report = (reporter, version = '1', author = { sub: people[3].sub }) =>
    it.v1('POST', '/reports', {
      reporter: reporter.sub,
      category: 'spam',
      item: { kind: 'post', id: 'p1', version, author, url: 'http://localhost/p/p1' },
    });
  const decisions = async () =>
    (await it.v1('GET', '/report-decisions')).body.events.map((d) => d.hidden);
  assert.equal((await report(people[3])).body.code, 'own-content');
  assert.equal((await report(people[0], '1', {})).body.code, 'validation');
  assert.equal((await report(people[0], '1', { sub: 'nobody' })).body.code, 'unknown-person');
  assert.deepEqual(
    [
      (await report(people[0])).status,
      (await report(people[0])).status,
      (await report(people[1])).status,
    ],
    [201, 200, 201]
  );
  assert.deepEqual(await decisions(), []);
  await report(people[2]);
  assert.deepEqual(await decisions(), [true]);
  await it.made('/decisions', { kind: 'post', itemId: 'p1', hidden: false });
  for (const person of people.slice(0, 3)) await report(person);
  assert.deepEqual(await decisions(), [true, false]);
  for (const person of people.slice(0, 3)) await report(person, '2');
  assert.deepEqual(await decisions(), [true, false, true]);
  const { body } = await it.send('POST', '/test/decisions', {
    kind: 'profile',
    itemId: people[0].workspaces[0].id,
    hidden: true,
  });
  assert.equal(body.sub, people[0].sub);
});

test('a bug report is for whoever runs the apps', async (t) => {
  const it = await start(t);
  assert.deepEqual((await it.v1('GET', '/bug-reports')).body, { open: true });
  const report = { reporter: 'sub-alice', text: 'The list is empty.', path: '/w/lab' };
  assert.equal((await it.v1('POST', '/bug-reports', report)).status, 202);
  assert.equal((await it.v1('POST', '/bug-reports', { ...report, text: '' })).status, 400);
  assert.deepEqual((await it.send('GET', '/test/bug-reports')).body, [report]);
});

test('an app hears about the profiles it knows, and about follows and blocks between them', async (t) => {
  const it = await start(t);
  const id = (person) => person.workspaces[0].id;
  const ann = id(await it.made('/people', { username: 'ann' }));
  const ben = id(await it.made('/people', { username: 'ben', name: 'Benjamin B.' }));
  const cat = id(await it.made('/people', { username: 'cat' }));
  const acme = (await it.made('/teams', { name: 'Acme', owner: 'ann' })).id;
  let after = 0;
  const news = async () => {
    const { body } = await it.v1('GET', `/profile-changes?after=${after}`);
    after = body.nextCursor;
    return body.events.map((e) => [e.kind, e.profileId, e.profile?.handle ?? e.targetId, e.on]);
  };
  const put = async (path) => {
    const { status, body } = await it.v1('PUT', `/profiles/${path}`);
    return body.code ?? status;
  };

  assert.equal(await put(`${ann}/follows/${ben}`), 'profile-not-found');
  const { profiles } = (await it.v1('POST', '/profiles', { ids: [ann, ben, acme, 'ws_gone'] }))
    .body;
  assert.deepEqual(profiles[1], {
    id: ben,
    kind: 'person',
    sub: 'sub-ben',
    teamId: null,
    handle: 'ben',
    oldHandles: [],
    name: null,
    bio: null,
    links: [],
    picture: null,
    hidden: false,
  });
  assert.deepEqual([profiles.length, profiles[2].name, profiles[2].sub], [3, 'Acme', null]);
  assert.equal((await news()).length, 3);
  assert.deepEqual(await news(), []);

  assert.deepEqual(
    [
      await put(`${ann}/follows/${ben}`),
      await put(`${ann}/follows/${ann}`),
      await put(`${acme}/follows/${ben}`),
      await put(`${ann}/follows/${cat}`),
    ],
    [204, 'own-profile', 'profile-not-found', 'profile-not-found']
  );
  assert.deepEqual(await news(), [['follow', ann, ben, true]]);
  // Cat does this in another app, and this one hears of it once it knows Cat.
  await it.send('PUT', '/test/profiles/cat/follows/ben');
  assert.deepEqual(await news(), []);
  await it.v1('POST', '/profiles', { ids: [cat] });
  assert.deepEqual(await news(), [
    ['profile', cat, 'cat', undefined],
    ['follow', cat, ben, true],
  ]);

  assert.equal(await put(`${ben}/blocks/${ann}`), 204);
  assert.deepEqual(await news(), [
    ['follow', ann, ben, false],
    ['block', ben, ann, true],
  ]);
  assert.equal(await put(`${ann}/follows/${ben}`), 'profile-not-found');
  assert.equal((await it.v1('DELETE', `/profiles/${ben}/blocks/${ann}`)).status, 204);
  assert.deepEqual(await news(), [['block', ben, ann, false]]);

  await it.send('PATCH', '/test/profiles/ben', { handle: 'benny', name: 'Ben', bio: 'I bake.' });
  await it.send('DELETE', '/test/people/cat');
  const { events } = (await it.v1('GET', `/profile-changes?after=${after}&limit=100`)).body;
  assert.deepEqual(
    events.map((e) => [e.profileId, e.profile?.handle, e.profile?.oldHandles, e.profile?.name]),
    [
      [ben, 'benny', ['ben'], 'Ben'],
      [cat, undefined, undefined, undefined],
    ]
  );
  assert.equal(
    (await it.send('POST', '/test/teams', { name: 'Ben', owner: 'ann' })).body.code,
    'handle-taken'
  );
  await it.made('/decisions', { kind: 'profile', itemId: ben, hidden: true });
  assert.equal(await put(`${ben}/follows/${ann}`), 'profile-hidden');
  assert.equal(await put(`${ann}/follows/${ben}`), 'profile-not-found');
});

test('a picture is a JPEG with a new address each time', async (t) => {
  const it = await start(t);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const { workspaces } = await it.made('/people', { username: 'ann' });
  const change = async () =>
    (await it.send('PATCH', '/test/profiles/ann', { picture: jpeg.toString('base64') })).body
      .picture;
  const [first, picture] = [await change(), await change()];
  const get = (id) =>
    fetch(`${it.url}/v1/pictures/${id}`, { headers: { Authorization: `Bearer ${it.service}` } });
  assert.equal((await get(picture)).status, 404);
  await it.v1('POST', '/profiles', { ids: [workspaces[0].id] });
  const answer = await get(picture);
  assert.equal(answer.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await answer.arrayBuffer()), jpeg);
  assert.equal((await get(first)).status, 404);
});

test('an agent has a handle of its own, from the same set', async (t) => {
  const it = await start(t);
  const { sub } = await it.made('/people', { username: 'ann' });
  const team = await it.made('/teams', { name: 'Acme', owner: 'ann' });
  const send = async (method, path, more) => {
    const { body } = await it.v1(method, `/workspaces/${team.id}/agents${path}`, {
      product: 'caxadia',
      actorSub: sub,
      ...more,
    });
    return body.code ?? body.agent;
  };
  const add = (handle) => send('POST', '', { agentRef: `ref-${handle}`, name: 'Scout', handle });
  assert.deepEqual(
    [await add('ann'), await add('No'), await add('support')],
    ['handle-taken', 'invalid-handle', 'handle-reserved']
  );
  const { agentId } = await add('scout');
  const change = (handle) => send('PATCH', `/${agentId}`, { handle });
  assert.equal((await change('scout-2')).handle, 'scout-2');
  assert.equal(await change('scout-3'), 'handle-changed-recently');
  const [card] = (await it.v1('POST', '/profiles', { ids: [agentId] })).body.profiles;
  assert.deepEqual(
    [card.kind, card.teamId, card.handle, card.oldHandles, card.name],
    ['agent', team.id, 'scout-2', ['scout'], 'Scout']
  );
});

test('the tokens of a new account have no workspaces until it is ready', async (t) => {
  const it = await start(t);
  await it.made('/people', { username: 'ann', ready: false });
  const claims = async () => {
    const { access_token } = (await it.send('POST', '/test/people/ann/tokens')).body;
    return JSON.parse(Buffer.from(access_token.split('.')[1], 'base64url').toString());
  };
  assert.equal((await claims()).workspaces, undefined);
  await it.send('PATCH', '/test/people/ann', { ready: true });
  assert.equal((await claims()).workspaces.length, 1);
});

test('someone without a handle chooses one and comes back', async (t) => {
  const it = await start(t);
  const { workspaces } = await it.made('/people', { username: 'ann', handle: null });
  await it.made('/people', { username: 'ben' });
  const { cookie, ...first } = await signIn(it, 'ann');
  const { refresh_token } = (await redeem(it, first)).body;
  const [card] = (await it.v1('POST', '/profiles', { ids: [workspaces[0].id] })).body.profiles;
  assert.equal(card.handle, null);
  assert.equal(
    (await it.send('PUT', '/test/profiles/ben/follows/ann')).body.code,
    'profile-not-found'
  );
  assert.equal((await it.send('PUT', '/test/profiles/ann/follows/ben')).body.code, 'handle-needed');

  const page = `/welcome?product=caxadia&return=${encodeURIComponent('http://localhost:4200/x?a=1')}`;
  assert.equal((await it.send('GET', page)).status, 401);
  assert.match((await it.send('GET', page, undefined, { cookie })).body, /name="handle"/);
  const choose = (handle, to = page) =>
    it.send('POST', to, { handle }, { cookie }).then((r) => r.body.code ?? r);
  assert.equal(await choose('ben'), 'handle-taken');
  assert.equal(await choose('ann-b', '/welcome?return=https://example.com/'), 'invalid-request');
  assert.equal((await choose('ann-b')).headers.get('location'), 'http://localhost:4200/x?a=1');
  assert.match((await it.send('GET', page, undefined, { cookie })).body, /You're @ann-b/);
  const { body } = await it.form({
    grant_type: 'refresh_token',
    client_id: 'caxadia',
    refresh_token,
  });
  assert.equal(claims(body.access_token).workspaces[0].slug, 'ann-b');
});

test('a connected assistant works in one workspace while its person is in it', async (t) => {
  const it = await start(t);
  const { sub } = await it.made('/people', { username: 'alice' });
  await it.made('/people', { username: 'bob' });
  const team = await it.made('/teams', {
    name: 'Acme',
    owner: 'bob',
    members: { alice: 'member' },
  });
  const resource = 'http://localhost:4200/mcp';
  const connection = await it.made('/connections', {
    who: 'alice',
    workspaceId: team.id,
    scope: 'caxadia.read',
    resource,
  });
  const ask = (more) =>
    it
      .v1('POST', '/oauth/introspect', {
        product: 'caxadia',
        resource,
        token: connection.token,
        ...more,
      })
      .then((r) => r.body);
  const answer = await ask();
  assert.deepEqual(
    [answer.active, answer.sub, answer.scope, answer.workspace.id, answer.workspace.role],
    [true, sub, 'caxadia.read', team.id, 'member']
  );
  assert.equal((await ask({ token: undefined, connectionId: connection.id, sub })).active, true);
  assert.deepEqual(await ask({ resource: 'http://localhost:4200/other' }), { active: false });
  await it.send('DELETE', `/test/workspaces/${team.id}/members/alice`);
  assert.deepEqual(await ask(), { active: false });
});

test('something for sale has a price, and opens for who bought it', async (t) => {
  const it = await start(t);
  await it.made('/people', { username: 'ada', sub: 'ada-sub' });
  const offer = { resource: 'pass', label: 'Pass', kind: 'monthly', amount: 300, currency: 'usd' };
  await it.made('/offers', offer);
  assert.deepEqual((await it.v1('GET', '/commerce/offers?product=caxadia')).body, {
    offers: [offer],
  });
  const ask = async () =>
    (
      await it.v1('POST', '/commerce/access', {
        product: 'caxadia',
        resource: 'pass',
        accountSub: 'ada-sub',
      })
    ).body.granted;
  assert.equal(await ask(), false);
  await it.send('PUT', '/test/people/ada/purchases/pass');
  assert.equal(await ask(), true);
  await it.send('DELETE', '/test/people/ada/purchases/pass');
  assert.equal(await ask(), false);
});

test('people sell what they made, after a review', async (t) => {
  const it = await start(t);
  for (const who of ['ada', 'bob']) await it.made('/people', { username: who, sub: `${who}-sub` });
  const { id: workspaceId } = await it.made('/teams', { name: 'Lab', owner: 'ada' });
  const about = { product: 'caxadia', resource: 'title-1' };
  const listing = { ...about, kind: 'sale', accountSub: 'ada-sub', workspaceId, version: 'v1' };
  const ask = async (path, body) => (await it.v1('POST', `/commerce/${path}`, body)).body;
  const change = (body) =>
    it.v1('POST', '/commerce/listings', {
      ...listing,
      artifactType: 'poem',
      amount: 499,
      policyRevision: 1,
      ...body,
    });
  const quote = (accountSub, version = 'v1') => ask('quote', { ...about, version, accountSub });
  const offer = { action: 'offer', label: 'Tide' };

  await it.send('PUT', '/test/people/ada/seller', { step: 'apply' });
  const first = await ask('listings/status', listing);
  assert.deepEqual([first.state, first.seller, first.revision], ['new', 'apply', 0]);
  assert.equal((await change(offer)).body.code, 'creator-approval-required');
  await it.send('PUT', '/test/people/ada/seller', { step: 'ready' });
  assert.equal((await change({ ...offer, accountSub: 'bob-sub' })).body.code, 'creator-required');
  assert.equal((await change({ ...offer, amount: 1 })).status, 400);

  const asked = (await change(offer)).body;
  assert.deepEqual([asked.state, asked.revision, asked.fee], ['pending', 1, 50]);
  assert.equal((await change(offer)).body.code, 'offer-changed');
  assert.deepEqual((await quote('bob-sub')).offers, []);
  await it.send('PATCH', `/test/listings/${asked.id}`, { state: 'active' });
  const { offers } = await quote('bob-sub');
  assert.deepEqual([offers.length, offers[0].id, offers[0].amount], [1, asked.id, 499]);
  assert.deepEqual((await quote('bob-sub', 'v2')).offers, []);
  assert.equal((await quote('ada-sub')).own, true);

  await it.send('PUT', '/test/people/bob/purchases/title-1');
  const bought = await quote('bob-sub');
  assert.deepEqual([bought.granted, bought.offers], [true, []]);
  const owned = await ask('purchases', { product: 'caxadia', accountSub: 'bob-sub' });
  assert.deepEqual(owned.resources, ['title-1']);
  const { sales } = await ask('sales', { ...about, accountSub: 'ada-sub', workspaceId });
  assert.deepEqual(sales[0].allTime, { count: 1, returned: 0, net: 499, share: 449 });

  const cheaper = (await change({ action: 'price', amount: 299, revision: 1 })).body;
  assert.deepEqual([cheaper.state, cheaper.amount, cheaper.revision], ['active', 299, 2]);
  await ask('listings/withdraw', { ...about, version: 'v1', receipt: 'one' });
  const stopped = await ask('listings/status', listing);
  assert.deepEqual([stopped.state, stopped.approved], ['paused', 'v1']);
  assert.equal((await change({ ...offer, revision: stopped.revision })).body.state, 'active');
  const listed = (await it.send('GET', '/test/listings')).body;
  assert.deepEqual(
    listed.map((l) => l.resource),
    ['title-1']
  );
});

test('an outage answers for the service, not for sign-in or the test API', async (t) => {
  const it = await start(t);
  await it.send('PUT', '/test/outage', { times: 1, retryAfter: 1 });
  const down = await it.v1('GET', '/account-deletions');
  assert.deepEqual([down.status, down.headers.get('retry-after')], [503, '1']);
  assert.equal((await it.v1('GET', '/account-deletions')).status, 200);
  await it.send('PUT', '/test/outage', {});
  for (let i = 0; i < 2; i++) assert.equal((await it.v1('GET', '/account-deletions')).status, 503);
  assert.equal((await it.send('GET', '/.well-known/openid-configuration')).status, 200);
  await it.send('DELETE', '/test/outage');
  assert.equal((await it.v1('GET', '/account-deletions')).status, 200);
  assert.equal((await it.send('GET', '/test/requests')).body.length, 5);
});

test('mistakes are told apart', async (t) => {
  const it = await start(t);
  assert.deepEqual(
    [(await it.send('GET', '/nothing')).status, (await it.send('PUT', '/test/people')).status],
    [404, 405]
  );
  const broken = await fetch(`${it.url}/test/people`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{',
  });
  assert.deepEqual([broken.status, (await broken.json()).code], [400, 'invalid-request']);
  const {
    workspaces: [{ id }],
  } = await it.made('/people', { username: 'alice' });
  assert.equal(
    (await it.send('PATCH', `/test/workspaces/${id}`, { teir: 'pro' })).body.detail,
    'Unknown: teir'
  );
  assert.equal((await it.send('GET', '/test/people/zoe')).body.code, 'account-not-found');
});
