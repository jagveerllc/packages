// The internal service API an app's server calls: /v1, with the app's service client.
// @ts-check
import { randomBytes } from 'node:crypto';
import { newId, Accounts } from './accounts.mjs';
import { Problem, valid } from './http.mjs';

const METERS = ['ai_tokens', 'cloud_cpu_seconds'];
const CATEGORIES = [
  'spam',
  'harassment',
  'unsafe',
  'illegal',
  'copyright',
  'impersonation',
  'malware',
  'other',
];
const RESERVATION_MINUTES = 15;
const MAX_LIFETIME = 2 * 60 * 60_000;

/**
 * @typedef {{ id: string, workspaceId: string, sub: string, meter: string, quantity: number, key: string,
 *   state: 'active' | 'committed' | 'released', used: number | null, createdAt: number, expiresAt: number }} Usage
 * @typedef {{ id: string, token: string, sub: string, workspaceId: string, scope: string, resource: string, clientName: string,
 *   until: number }} Connection
 * @typedef {{ resource: string, label: string, kind: string, amount: number, currency: string }} Offer
 * @typedef {{ kind: string, itemId: string, version: string, hidden: boolean, decided: string | null, reporters: Set<string>,
 * }} Case
 */

export class Services {
  /** @type {Usage[]} */ usage = [];
  /** @type {{ product: string, accountSub?: string, kind: string, subject: string, to: string, idempotencyKey: string }[]} */ emails =
    [];
  /** @type {Connection[]} */ connections = [];
  /** What people can buy. @type {Offer[]} */ offers = [];
  /** Who bought what, as `sub resource`. @type {Set<string>} */ purchases = new Set();
  /** @type {any[]} */ reports = [];
  /** @type {any[]} */ bugReports = [];
  /** @type {{ id: number, kind: string, itemId: string, sub?: string, hidden: boolean, decidedAt: string }[]} */ decisions =
    [];
  /** @type {Map<string, Case>} */ #cases = new Map();
  /** The next reservations to release as soon as they are made, as an expired hold would be. */ releaseNext = 0;
  #event = Date.now();

  /** @param {{ accounts: Accounts, signIn: import('./sign-in.mjs').SignIn, profiles: import('./profiles.mjs').Profiles,
   *   url: string }} parts */
  constructor({ accounts, signIn, profiles, url }) {
    this.accounts = accounts;
    this.signIn = signIn;
    this.profiles = profiles;
    this.url = url;
  }

  /** @returns {Record<string, import('./http.mjs').Handler>} */
  routes() {
    const { accounts, profiles } = this;
    return {
      // Usage
      'POST /v1/usage/reservations': this.#service(({ body }) => {
        const known = this.#replay(body);
        if (known) return { status: 201, body: this.#reservation(known) };
        const workspace = this.#charged(body);
        const left =
          workspace.usage === null ? Infinity : workspace.usage - this.#held(workspace.id);
        if (body.quantity > left || left <= 0)
          throw new Problem(402, 'usage-limit', 'Usage limit reached', {
            detail: "Usage limit reached. Add credit or upgrade the workspace's plan to continue.",
            links: {
              usage: this.#page(workspace.id, 'usage'),
              upgrade: this.#page(workspace.id, 'billing'),
            },
            workspaceId: workspace.id,
            product: accounts.app,
            requestedUsd: usd(body.quantity),
            availableUsd: usd(Math.max(left, 0)),
          });
        const usage = this.#hold(body);
        if (this.releaseNext > 0) {
          this.releaseNext--;
          usage.state = 'released';
        }
        return { status: 201, body: this.#reservation(usage) };
      }),
      'POST /v1/usage/reservations/:id/commit': this.#service(({ params, body }) => {
        const usage = this.#find(params.id);
        valid(Number.isInteger(body.quantity) && body.quantity >= 0, 'quantity: a whole number');
        if (usage.state === 'released')
          throw new Problem(409, 'reservation-released', 'The reservation was released');
        if (usage.state === 'committed' && usage.used !== body.quantity)
          throw new Problem(
            409,
            'reservation-committed',
            'The reservation was committed with another quantity'
          );
        if (usage.state === 'active') this.#charge(usage, body.quantity);
        return { body: { chargedUsd: usd(body.quantity) } };
      }),
      'POST /v1/usage/reservations/:id/release': this.#service(({ params }) => {
        const usage = this.#find(params.id);
        if (usage.state === 'committed')
          throw new Problem(409, 'reservation-committed', 'The reservation was committed');
        usage.state = 'released';
        return { status: 204 };
      }),
      'POST /v1/usage/reservations/:id/extend': this.#service(({ params, body }) => {
        const usage = this.#find(params.id);
        valid(
          Number.isInteger(body.minutes) && body.minutes >= 1 && body.minutes <= 15,
          'minutes: 1 to 15'
        );
        if (usage.state !== 'active')
          throw new Problem(409, `reservation-${usage.state}`, 'The reservation has ended');
        if (usage.expiresAt < Date.now())
          throw new Problem(409, 'reservation-expired', 'The reservation has expired');
        const until = Date.now() + body.minutes * 60_000;
        if (until > usage.createdAt + MAX_LIFETIME)
          throw new Problem(
            409,
            'reservation-max-lifetime',
            'A reservation lives two hours at most'
          );
        usage.expiresAt = Math.max(usage.expiresAt, until);
        return { body: this.#reservation(usage) };
      }),

      // Workspaces and people
      'GET /v1/workspaces/:id': this.#service(({ params, query }) => {
        this.#product(query['product'], true);
        return { body: accounts.state(accounts.workspace(params.id)) };
      }),
      'POST /v1/workspaces/state': this.#service(({ body }) => {
        this.#product(body.product, true);
        const ids = someIds(body.workspaceIds);
        return {
          body: {
            workspaces: ids
              .flatMap((id) => accounts.workspaces.get(id) ?? [])
              .map((w) => accounts.state(w)),
            missing: ids.filter((id) => !accounts.workspaces.has(id)),
          },
        };
      }),
      'GET /v1/accounts/:sub/workspaces': this.#service(({ params, query }) => {
        this.#product(query['product'], true);
        const { sub } = accounts.person(params.sub);
        return {
          body: {
            sub,
            workspaces: accounts
              .claim(sub)
              .map((e) => ({ ...e, validUntil: accounts.workspace(e.id).validUntil })),
          },
        };
      }),
      'GET /v1/accounts/:sub/settings': this.#service(({ params, query }) => {
        this.#product(query['product'], true);
        return { body: { settings: Object.fromEntries(accounts.settings.get(params.sub) ?? []) } };
      }),
      'PUT /v1/accounts/:sub/settings/:key': this.#service(({ params, body }) => {
        this.#product(body.product, true);
        valid(body.value !== undefined && body.value !== null, 'value: any JSON');
        if (!accounts.people.has(params.sub))
          throw new Problem(404, 'account-not-found', 'Account not found');
        const settings = accounts.settings.get(params.sub) ?? new Map();
        accounts.settings.set(params.sub, settings.set(params.key, body.value));
        return { status: 204 };
      }),

      // Agents
      'POST /v1/workspaces/:id/agents': this.#service(({ params, body }) => {
        const workspace = this.#agentTeam(params.id, body);
        valid(
          /^[!-~]{1,128}$/.test(body.agentRef ?? ''),
          'agentRef: 1 to 128 printable characters without spaces'
        );
        const known = workspace.agents.find((a) => a.agentRef === body.agentRef);
        if (known) return { body: { agent: known, ...accounts.counts(workspace) } };
        const agent = {
          agentId: newId('agt'),
          agentRef: body.agentRef,
          name: agentName(body.name),
          handle: body.handle ?? null,
          role: agentRole(body.role ?? 'member'),
          createdAt: new Date().toISOString(),
        };
        this.#room(workspace, agent.role, true);
        if (agent.handle !== null) accounts.takeHandle(agent.agentId, agent.handle);
        workspace.agents.push(agent);
        return {
          status: 201,
          headers: { Location: `/v1/workspaces/${workspace.id}/agents/${agent.agentId}` },
          body: { agent, ...accounts.counts(workspace) },
        };
      }),
      'PATCH /v1/workspaces/:id/agents/:agentId': this.#service(({ params, body }) => {
        const workspace = this.#agentTeam(params.id, body);
        const agent = workspace.agents.find((a) => a.agentId === params.agentId);
        if (!agent) throw new Problem(404, 'agent-not-found', 'Agent not found');
        valid(body.role || body.name || body.handle, 'role, name or handle is required');
        const next = {
          name: body.name ? agentName(body.name) : agent.name,
          role: body.role ? agentRole(body.role) : agent.role,
          handle: body.handle ?? agent.handle,
        };
        if (next.role === 'member' && agent.role !== 'member')
          this.#room(workspace, 'member', false);
        if (next.handle !== agent.handle) {
          // The first change is free, and then it stays for 30 days.
          if (profiles.find(agent.agentId).oldHandles.length)
            throw new Problem(
              409,
              'handle-changed-recently',
              'This handle can change again in 30 days.'
            );
          accounts.takeHandle(agent.agentId, next.handle);
        }
        Object.assign(agent, next);
        return { body: { agent, ...accounts.counts(workspace) } };
      }),
      'DELETE /v1/workspaces/:id/agents/:agentId': this.#service(({ params, query }) => {
        this.#product(query['product'], true);
        const workspace = accounts.workspace(params.id);
        if (query['actorSub'] && !workspace.deleted) this.#manager(workspace, query['actorSub']);
        workspace.agents = workspace.agents.filter((a) => a.agentId !== params.agentId);
        return { status: 204 };
      }),

      // What a workspace may publish and serve now (Ayrport)
      'POST /v1/entitlements/workspaces': this.#service(({ body }) => {
        this.#product(body.product, true);
        valid(body.accountSub, 'accountSub is required');
        return {
          body: accounts.claim(body.accountSub).map(({ id, slug, name, kind, role }) => {
            const workspace = accounts.workspace(id);
            return {
              workspaceId: id,
              slug,
              name,
              kind,
              role,
              canPublish: accounts.canServe(workspace) && role !== 'viewer',
              paidThrough: workspace.paidThrough,
            };
          }),
        };
      }),
      'POST /v1/entitlements/availability': this.#service(({ body }) => {
        this.#product(body.product, true);
        return { body: someIds(body.workspaceIds).map((id) => this.#availability(id)) };
      }),
      'POST /v1/entitlements/resolve': this.#service(({ body }) => {
        this.#product(body.product, true);
        valid(body.capability === 'publish_games', 'capability: publish_games');
        const role = accounts.live(body.workspaceId).members.get(body.accountSub);
        if (!role) throw new Problem(404, 'workspace-not-found', 'Workspace not found');
        return { body: { workspaceId: body.workspaceId, role } };
      }),
      'GET /v1/entitlements/events': this.#service(({ query }) => feed(accounts.losses, query)),

      // Email
      'POST /v1/emails': this.#service(({ body }) => this.#email(body)),
      'POST /v1/emails/invitations': this.#service(({ body }) => this.#invite(body)),
      'GET /v1/digests/recipients': this.#service(({ query }) => {
        this.#product(query['product'], false);
        valid(['daily', 'weekly'].includes(query['period']), 'period: daily or weekly');
        const limit = Number(query['limit'] ?? 500);
        const all = [...accounts.people.values()]
          .filter((p) => p.digest === query['period'] && p.emailVerified)
          .map((p) => p.sub)
          .sort()
          .filter((sub) => sub > (query['after'] ?? ''));
        return {
          body: {
            recipients: all.slice(0, limit),
            nextCursor: all.length > limit ? all[limit - 1] : null,
          },
        };
      }),

      // Profiles, follows and blocks
      'POST /v1/profiles': this.#service(({ body }) => ({
        body: { profiles: profiles.know(body.ids) },
      })),
      'GET /v1/profile-changes': this.#service(({ query }) => {
        const { after, limit } = page(query);
        return { body: profiles.changes(after, limit) };
      }),
      'GET /v1/pictures/:picture': this.#service(({ params }) => ({
        jpeg: profiles.picture(params.picture),
      })),
      'PUT /v1/profiles/:id/follows/:target': this.#service(({ params }) =>
        profiles.relateKnown(params.id, 'follow', params.target, true)
      ),
      'DELETE /v1/profiles/:id/follows/:target': this.#service(({ params }) =>
        profiles.relateKnown(params.id, 'follow', params.target, false)
      ),
      'PUT /v1/profiles/:id/blocks/:target': this.#service(({ params }) =>
        profiles.relateKnown(params.id, 'block', params.target, true)
      ),
      'DELETE /v1/profiles/:id/blocks/:target': this.#service(({ params }) =>
        profiles.relateKnown(params.id, 'block', params.target, false)
      ),

      // Deleted accounts, reports, bug reports and connected assistants
      'GET /v1/account-deletions': this.#service(({ query }) => feed(accounts.deletions, query)),
      'POST /v1/reports': this.#service(({ body }) => this.#report(body)),
      'GET /v1/bug-reports': this.#service(() => ({ body: { open: true } })),
      'POST /v1/bug-reports': this.#service(({ body }) => {
        valid(body.reporter && body.text && body.path?.startsWith('/'), 'reporter, text and path');
        this.bugReports.push(body);
        return { status: 202 };
      }),
      'GET /v1/report-decisions': this.#service(({ query }) => feed(this.decisions, query)),
      'POST /v1/oauth/introspect': this.#service(({ body }) => {
        this.#product(body.product, true);
        const found = this.connections.find(
          (c) =>
            c.resource === body.resource &&
            (body.token ? c.token === body.token : c.id === body.connectionId && c.sub === body.sub)
        );
        const workspace =
          found && accounts.claim(found.sub).find((w) => w.id === found.workspaceId);
        if (!found || !workspace || found.until < Date.now()) return { body: { active: false } };
        return {
          body: {
            active: true,
            sub: found.sub,
            client_id: 'test-client',
            client_name: found.clientName,
            aud: found.resource,
            exp: Math.floor(found.until / 1000),
            scope: found.scope,
            connection_id: found.id,
            workspace,
          },
        };
      }),
      'POST /v1/commerce/access': this.#service(({ body }) => {
        this.#product(body.product, true);
        valid(body.accountSub && body.resource, 'accountSub and resource are required');
        return { body: { granted: this.purchases.has(`${body.accountSub} ${body.resource}`) } };
      }),
      'GET /v1/commerce/offers': this.#service(({ query }) => {
        this.#product(query['product'], true);
        return { body: { offers: this.offers } };
      }),
    };
  }

  /** @param {{ who?: string, workspaceId?: string, scope?: string, resource?: string, clientName?: string, minutes?: number }} grant */
  connect({ who, workspaceId, scope, resource, clientName = 'Claude', minutes = 15 }) {
    valid(
      who && workspaceId && scope && resource,
      'who, workspaceId, scope and resource are required'
    );
    const { sub } = this.accounts.person(who);
    valid(this.accounts.live(workspaceId).members.has(sub), 'who: not a member of the workspace');
    /** @type {Connection} */
    const connection = {
      id: newId('con'),
      token: `jgmcp_${randomBytes(32).toString('base64url')}`,
      sub,
      workspaceId,
      scope,
      resource,
      clientName,
      until: Date.now() + minutes * 60_000,
    };
    this.connections.push(connection);
    return connection;
  }

  /** Puts something up for sale. @param {Partial<Offer>} offer */
  sell({ resource, label, kind = 'sale', amount, currency = 'usd' }) {
    valid(resource && label && amount, 'resource, label and amount are required');
    valid(['sale', 'monthly', 'yearly'].includes(kind), 'kind: sale, monthly or yearly');
    const offer = { resource, label, kind, amount, currency };
    this.offers.push(offer);
    return offer;
  }

  /** A person paid, or was refunded. @param {string} who @param {string} resource @param {boolean} on */
  buy(who, resource, on) {
    const bought = `${this.accounts.person(who).sub} ${resource}`;
    if (on) this.purchases.add(bought);
    else this.purchases.delete(bought);
  }

  /** A moderator's decision, or the one three reports make. @param {{ kind?: string, itemId?: string, hidden?: boolean }} decision
   * @param {string | null} [by] */
  decide({ kind, itemId, hidden }, by = 'moderator') {
    valid(kind && itemId && typeof hidden === 'boolean', 'kind, itemId and hidden are required');
    const found = this.#case(kind, itemId, '');
    found.hidden = hidden;
    if (kind === 'profile' || kind === 'agent') this.profiles.hide(itemId, hidden);
    if (by) Object.assign(found, { decided: hidden ? null : found.version, reporters: new Set() });
    const owner = kind === 'profile' ? this.accounts.workspaces.get(itemId) : undefined;
    const decision = {
      id: ++this.#event,
      kind,
      itemId,
      ...(owner?.kind === 'personal' && { sub: [...owner.members.keys()][0] }),
      hidden,
      decidedAt: new Date().toISOString(),
    };
    this.decisions.push(decision);
    return decision;
  }

  /** @param {any} body @returns {import('./http.mjs').Reply} */
  #report({ reporter, category, reason, item }) {
    valid(CATEGORIES.includes(category), `category: one of ${CATEGORIES.join(', ')}`);
    valid(category !== 'other' || reason, 'reason is required for "other"');
    valid((reason ?? '').length <= 1000, 'reason: 1,000 characters at most');
    valid(
      /^[a-z-]{1,32}$/.test(item?.kind ?? '') && item.id && item.version && item.url,
      'item: kind, id, version and url are required'
    );
    const { author } = item;
    valid(
      ['profile', 'agent'].includes(item.kind) ? !author : !!author?.sub !== !!author?.workspaceId,
      'item.author: a sub or a workspaceId, and none for a profile or an agent'
    );
    const team = this.accounts.workspaces.get(
      author?.workspaceId ?? (item.kind === 'profile' ? item.id : '')
    );
    const known = item.kind === 'agent' || !!team || this.accounts.people.has(author?.sub);
    if (!known || !this.accounts.people.has(reporter))
      throw new Problem(400, 'unknown-person', 'Nobody has this subject or workspace');
    if (author?.sub === reporter || team?.members.has(reporter))
      throw new Problem(400, 'own-content', 'This is your own');
    const found = this.#case(item.kind, item.id, item.version);
    // A new version counts from zero.
    if (found.version !== item.version)
      Object.assign(found, { version: item.version, reporters: new Set() });
    if (found.reporters.has(reporter))
      return {
        body: {
          id: this.reports.findLast(
            (r) => r.reporter === reporter && r.item.kind === item.kind && r.item.id === item.id
          ).id,
        },
      };
    found.reporters.add(reporter);
    const report = { id: newId('rep'), reporter, category, reason: reason ?? null, item };
    this.reports.push(report);
    if (
      found.reporters.size === 3 &&
      !found.hidden &&
      found.decided !== item.version &&
      !['profile', 'agent'].includes(item.kind)
    )
      this.decide({ kind: item.kind, itemId: item.id, hidden: true }, null);
    return { status: 201, body: { id: report.id } };
  }

  /** @param {string} kind @param {string} itemId @param {string} version @returns {Case} */
  #case(kind, itemId, version) {
    const key = `${kind}/${itemId}`;
    const found = this.#cases.get(key) ?? {
      kind,
      itemId,
      version,
      hidden: false,
      decided: null,
      reporters: new Set(),
    };
    this.#cases.set(key, found);
    return found;
  }

  /** @param {any} body @returns {import('./http.mjs').Reply} */
  #email(body) {
    this.#product(body.product, true);
    valid(['activity', 'digest'].includes(body.kind), 'kind: activity or digest');
    valid(line(body.subject, 150), 'subject: one line, 150 characters at most');
    valid((body.intro ?? '').length <= 2000, 'intro: 2,000 characters at most');
    valid(line(body.idempotencyKey, 200), 'idempotencyKey: one line, 200 characters at most');
    const items = body.items ?? [];
    valid(
      items.length <= 50 &&
        items.every((/** @type {any} */ i) => line(i.title, 200) && (i.text ?? '').length <= 1000),
      'items: 50 at most, each with a title'
    );
    valid(
      !body.action || line(body.action.label, 60),
      'action.label: one line, 60 characters at most'
    );
    for (const link of [...items.map((/** @type {any} */ i) => i.url), body.action?.url].filter(
      (url) => url != null
    ))
      if (!URL.canParse(link))
        throw new Problem(400, 'invalid-link', 'Links are absolute', { detail: link });
    const person = this.accounts.people.get(body.accountSub);
    if (!person) return skipped('unknown-account');
    if (body.kind === 'activity' ? !person.activity : !person.digest) return skipped('turned-off');
    if (!person.emailVerified) return skipped('no-verified-email');
    return this.#queued({ to: person.email, ...body });
  }

  /** @param {any} body */
  #invite(body) {
    this.#product(body.product, true);
    valid(/^[^\s@]+@[^\s@]+$/.test(body.address ?? ''), 'address: an email address');
    valid(line(body.title, 200), 'title: one line, 200 characters at most');
    valid(line(body.idempotencyKey, 200), 'idempotencyKey: one line, 200 characters at most');
    if (!URL.canParse(body.url))
      throw new Problem(400, 'invalid-link', 'Links are absolute', { detail: body.url });
    const sender = this.accounts.people.get(body.fromSub);
    if (!sender) return skipped('unknown-account');
    if (!sender.emailVerified) return skipped('no-verified-email');
    const subject = `${sender.name} shared "${body.title}" with you`;
    return this.#queued({ to: body.address, kind: 'invitation', subject, ...body });
  }

  /** @param {any} email */
  #queued(email) {
    if (!this.emails.some((e) => e.idempotencyKey === email.idempotencyKey))
      this.emails.push(email);
    return { status: 202, body: { status: 'queued' } };
  }

  /** @param {string} id */
  #availability(id) {
    const { accounts } = this;
    const w = accounts.workspaces.get(id);
    const canServe = !!w && accounts.canServe(w);
    const state = !w ? 'unknown' : w.deleted ? 'deleted' : w.suspended ? 'suspended' : 'active';
    const open = w && state === 'active' ? w : null;
    const lost = accounts.losses.filter((l) => l.workspaceId === id).at(-1);
    return {
      workspaceId: id,
      workspaceState: state,
      canServe,
      paidThrough: open?.paidThrough ?? null,
      validUntil: canServe ? (w?.validUntil ?? w?.paidThrough ?? null) : null,
      permanent: canServe && !w?.validUntil && !w?.paidThrough,
      limits: open?.included ? open.limits : {},
      endedAt: open && !canServe ? (lost?.effectiveAt ?? null) : null,
      grantSource: !canServe ? 'none' : w?.tier === 'free' ? 'free' : 'subscription',
      revision: w?.v ?? 0,
    };
  }

  /** @param {import('./http.mjs').Handler} handler @returns {import('./http.mjs').Handler} */
  #service(handler) {
    return (request) => {
      this.signIn.requireService(request.headers.authorization);
      return handler(request);
    };
  }

  /** @param {string | undefined} product @param {boolean} required */
  #product(product, required) {
    if (!product && required) throw new Problem(400, 'product-required', 'Name the product');
    if (product && product !== this.accounts.app)
      throw new Problem(403, 'product-mismatch', 'Another product');
  }

  /** The workspace a charge goes to, once the person may use metered features there. @param {any} body */
  #charged({ workspaceId, product, accountSub, meter, quantity, idempotencyKey }) {
    this.#product(product, false);
    const [prefix, name] = String(meter).includes('.')
      ? String(meter).split('.')
      : [this.accounts.app, meter];
    if (prefix !== this.accounts.app)
      throw new Problem(400, 'meter-product-mismatch', "Another product's meter");
    if (!METERS.includes(name)) throw new Problem(400, 'unknown-meter', 'Unknown meter');
    valid(
      Number.isInteger(quantity) && quantity >= 0 && idempotencyKey && accountSub,
      'quantity, accountSub and idempotencyKey are required'
    );
    const workspace = this.accounts.live(workspaceId);
    const role = workspace.members.get(accountSub);
    if (!role) throw new Problem(403, 'not-a-member', 'Not a member of the workspace');
    if (role === 'viewer')
      throw new Problem(403, 'role-not-allowed', "Viewers can't use metered features");
    if (!workspace.included)
      throw new Problem(
        403,
        'product-not-included',
        "The workspace's plan doesn't include the product"
      );
    return workspace;
  }

  /** The earlier usage with this key; the same key for something else is refused. @param {any} body */
  #replay({ idempotencyKey, workspaceId, accountSub, meter, quantity }) {
    const known = this.usage.find((u) => u.key === idempotencyKey);
    if (
      known &&
      (known.workspaceId !== workspaceId ||
        known.sub !== accountSub ||
        known.meter !== meter ||
        known.quantity !== quantity)
    )
      throw new Problem(409, 'idempotency-key-reused', 'The key was used for something else');
    return known;
  }

  /** @param {any} body */
  #hold({ workspaceId, accountSub, meter, quantity, idempotencyKey }) {
    const now = Date.now();
    /** @type {Usage} */
    const usage = {
      id: newId('rsv'),
      workspaceId,
      sub: accountSub,
      meter,
      quantity,
      key: idempotencyKey,
      state: 'active',
      used: null,
      createdAt: now,
      expiresAt: now + RESERVATION_MINUTES * 60_000,
    };
    this.usage.push(usage);
    return usage;
  }

  /** @param {Usage} usage @param {number} quantity */
  #charge(usage, quantity) {
    Object.assign(usage, { state: 'committed', used: quantity });
    const workspace = this.accounts.workspace(usage.workspaceId);
    if (workspace.usage !== null) workspace.usage -= quantity;
  }

  /** @param {string} workspaceId */
  #held(workspaceId) {
    return this.usage
      .filter(
        (u) => u.workspaceId === workspaceId && u.state === 'active' && u.expiresAt > Date.now()
      )
      .reduce((sum, u) => sum + u.quantity, 0);
  }

  /** @param {string} id */
  #find(id) {
    const usage = this.usage.find((u) => u.id === id);
    if (!usage) throw new Problem(404, 'reservation-not-found', 'Reservation not found');
    return usage;
  }

  /** @param {Usage} usage */
  #reservation(usage) {
    return { reservationId: usage.id, expiresAt: new Date(usage.expiresAt).toISOString() };
  }

  /** @param {string} id @param {any} body */
  #agentTeam(id, { product, actorSub }) {
    this.#product(product, true);
    const workspace = this.accounts.live(id);
    if (workspace.kind !== 'team') throw new Problem(409, 'team-only', 'Agents belong to Teams');
    this.#manager(workspace, actorSub);
    return workspace;
  }

  /** @param {import('./accounts.mjs').Workspace} workspace @param {string} sub */
  #manager(workspace, sub) {
    const role = workspace.members.get(sub);
    if (!role) throw new Problem(403, 'not-a-member', 'Not a member of the Team');
    if (role !== 'owner' && role !== 'admin')
      throw new Problem(403, 'role-not-allowed', 'Only Owners and Admins manage agents');
  }

  /** @param {import('./accounts.mjs').Workspace} workspace @param {string} role @param {boolean} added */
  #room(workspace, role, added) {
    if (!workspace.features.includes('agent_members'))
      throw new Problem(402, 'feature-not-included', "The plan doesn't include agents", {
        feature: 'agent_members',
        product: this.accounts.app,
        workspaceId: workspace.id,
        links: { upgrade: this.#page(workspace.id, 'billing') },
      });
    const { seats, members } = this.accounts.counts(workspace);
    const full =
      role === 'member' && seats.max !== null && seats.used >= seats.max
        ? 'seat-limit'
        : added && members.max !== null && members.count >= members.max
          ? 'member-limit'
          : null;
    if (full)
      throw new Problem(409, full, 'The Team is full', {
        workspaceId: workspace.id,
        links: { manageWorkspace: this.#page(workspace.id, 'members') },
      });
  }

  /** @param {string} workspaceId @param {string} page */
  #page(workspaceId, page) {
    return `${this.url}/w/${workspaceId}/${page}?product=${this.accounts.app}`;
  }
}

/** Two dollars a million, whatever the meter. @param {number} quantity */
const usd = (quantity) => ((quantity * 2) / 1e6).toFixed(6);

/** @param {unknown} ids @returns {string[]} */
function someIds(ids) {
  valid(Array.isArray(ids) && ids.length >= 1 && ids.length <= 100, 'workspaceIds: 1 to 100');
  return [...new Set(ids.map(String))];
}

/** One page of a list in commit order. @param {{ id: number }[]} all @param {Record<string, string>} query */
function feed(all, query) {
  const { after, limit } = page(query);
  const events = all.filter((e) => e.id > after).slice(0, limit);
  return { body: { events, nextCursor: events.at(-1)?.id ?? after } };
}

/** @param {string} reason */
const skipped = (reason) => ({ status: 202, body: { status: 'skipped', reason } });

/**
 * @param {unknown} text
 * @param {number} max
 */
const line = (text, max) =>
  typeof text === 'string' && text.length > 0 && text.length <= max && !/[\r\n]/.test(text);

/** @param {Record<string, string>} query */
function page(query) {
  const [after, limit] = [Number(query['after'] ?? 0), Number(query['limit'] ?? 100)];
  valid(
    Number.isInteger(after) && after >= 0 && Number.isInteger(limit) && limit >= 1 && limit <= 100,
    'after: 0 or more; limit: 1 to 100'
  );
  return { after, limit };
}

/** @param {unknown} name */
function agentName(name) {
  const text = String(name ?? '').trim();
  if (text.length < 1 || text.length > 100)
    throw new Problem(400, 'invalid-name', 'name: 1 to 100 characters');
  return text;
}

/** @param {unknown} role */
function agentRole(role) {
  const text = String(role).toLowerCase();
  if (text !== 'member' && text !== 'viewer')
    throw new Problem(400, 'invalid-role', 'role: member or viewer');
  return text;
}
