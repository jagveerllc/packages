// What a test does in place of a person in the account center: /test, without authentication.
// @ts-check
import { valid } from './http.mjs';

/** @typedef {{ status: number, retryAfter: number | null, times: number | null }} Outage */

export class TestApi {
  /** @type {Outage | null} */ outage = null;
  /** @type {{ method: string, path: string, body: unknown }[]} */ requests = [];

  /** @param {{ accounts: import('./accounts.mjs').Accounts, signIn: import('./sign-in.mjs').SignIn,
   *   services: import('./services.mjs').Services, profiles: import('./profiles.mjs').Profiles,
   *   market: import('./market.mjs').Market }} parts */
  constructor({ accounts, signIn, services, profiles, market }) {
    this.accounts = accounts;
    this.signIn = signIn;
    this.services = services;
    this.profiles = profiles;
    this.market = market;
  }

  /** @returns {Record<string, import('./http.mjs').Handler>} */
  routes() {
    const { accounts, signIn, services, profiles, market } = this;
    const person = (/** @type {string} */ who) => {
      const found = accounts.person(who);
      return { ...found, workspaces: accounts.claim(found.sub) };
    };
    const workspace = (/** @type {import('./accounts.mjs').Workspace} */ w) => ({
      ...w,
      id: w.id,
      members: Object.fromEntries(w.members),
    });
    const relate =
      (/** @type {'follow' | 'block'} */ kind, /** @type {boolean} */ on) =>
      (/** @type {import('./http.mjs').Request} */ { params }) =>
        profiles.relate(
          accounts.profileId(params.who),
          kind,
          accounts.profileId(params.target),
          on
        );
    return {
      'GET /test/health': () => ({ body: { ok: true } }),

      'POST /test/people': ({ body }) => ({
        status: 201,
        body: person(accounts.addPerson(body).sub),
      }),
      'GET /test/people/:who': ({ params }) => ({ body: person(params.who) }),
      'PATCH /test/people/:who': ({ params, body }) => {
        const found = accounts.person(params.who);
        for (const key of Object.keys(body))
          valid(
            ['name', 'email', 'emailVerified', 'ready', 'activity', 'digest'].includes(key),
            `Unknown: ${key}`
          );
        Object.assign(found, body);
        return { body: person(found.sub) };
      },
      'DELETE /test/people/:who': ({ params }) => {
        const { sub } = accounts.person(params.who);
        accounts.deletePerson(sub);
        signIn.endSessions(sub);
        return { status: 204 };
      },
      'POST /test/people/:who/tokens': ({ params }) => ({
        body: signIn.tokens(accounts.person(params.who).sub),
      }),
      'DELETE /test/people/:who/sessions': ({ params }) => {
        signIn.endSessions(accounts.person(params.who).sub);
        return { status: 204 };
      },

      'POST /test/teams': ({ body }) => ({ status: 201, body: workspace(accounts.addTeam(body)) }),
      'GET /test/workspaces/:id': ({ params }) => ({
        body: workspace(accounts.workspace(params.id)),
      }),
      'PATCH /test/workspaces/:id': ({ params, body }) => ({
        body: workspace(accounts.change(params.id, body)),
      }),
      'DELETE /test/workspaces/:id': ({ params }) => {
        accounts.deleteWorkspace(params.id);
        return { status: 204 };
      },
      'PUT /test/workspaces/:id/members/:who': ({ params, body }) => ({
        body: workspace(accounts.setMember(params.id, params.who, body.role ?? 'member')),
      }),
      'DELETE /test/workspaces/:id/members/:who': ({ params }) => ({
        body: workspace(accounts.setMember(params.id, params.who, null)),
      }),

      'GET /test/profiles/:who': ({ params }) => ({
        body: profiles.find(accounts.profileId(params.who)),
      }),
      'PATCH /test/profiles/:who': ({ params, body }) => ({
        body: profiles.edit(accounts.profileId(params.who), body),
      }),
      'PUT /test/profiles/:who/follows/:target': relate('follow', true),
      'DELETE /test/profiles/:who/follows/:target': relate('follow', false),
      'PUT /test/profiles/:who/blocks/:target': relate('block', true),
      'DELETE /test/profiles/:who/blocks/:target': relate('block', false),

      'GET /test/emails': () => ({ body: services.emails }),
      'GET /test/usage': () => ({ body: services.usage }),
      'PUT /test/usage/release-next': ({ body }) => {
        services.releaseNext = body.times ?? 1;
        return { status: 204 };
      },
      'POST /test/connections': ({ body }) => ({ status: 201, body: services.connect(body) }),
      'DELETE /test/connections/:id': ({ params }) => {
        services.connections = services.connections.filter((c) => c.id !== params.id);
        return { status: 204 };
      },
      'POST /test/offers': ({ body }) => ({ status: 201, body: market.sell(body) }),
      'PUT /test/people/:who/purchases/:resource': ({ params }) => {
        market.buy(params.who, params.resource, true);
        return { status: 204 };
      },
      'DELETE /test/people/:who/purchases/:resource': ({ params }) => {
        market.buy(params.who, params.resource, false);
        return { status: 204 };
      },
      'PUT /test/people/:who/seller': ({ params, body }) => {
        market.step(params.who, body.step);
        return { status: 204 };
      },
      'GET /test/listings': () => ({ body: [...market.listings.values()] }),
      'PATCH /test/listings/:id': ({ params, body }) => ({ body: market.decide(params.id, body) }),
      'GET /test/reports': () => ({ body: services.reports }),
      'GET /test/bug-reports': () => ({ body: services.bugReports }),
      'POST /test/decisions': ({ body }) => ({ status: 201, body: services.decide(body) }),

      'GET /test/requests': () => ({ body: this.requests }),
      'PUT /test/outage': ({ body }) => {
        this.outage = {
          status: body.status ?? 503,
          retryAfter: body.retryAfter ?? null,
          times: body.times ?? null,
        };
        return { status: 204 };
      },
      'DELETE /test/outage': () => {
        this.outage = null;
        return { status: 204 };
      },
    };
  }

  /** Remembers a call of the app's server and, during an outage, answers in place of the service.
   * @param {string} method @param {string} path @param {unknown} body @returns {import('./http.mjs').Reply | null} */
  observe(method, path, body) {
    this.requests.push({ method, path, body });
    if (this.requests.length > 1000) this.requests.shift();
    const { outage } = this;
    if (!outage) return null;
    if (outage.times !== null && --outage.times <= 0) this.outage = null;
    return {
      status: outage.status,
      body: { code: 'busy', title: 'An outage set by the test', status: outage.status },
      headers: outage.retryAfter === null ? {} : { 'Retry-After': String(outage.retryAfter) },
    };
  }
}
