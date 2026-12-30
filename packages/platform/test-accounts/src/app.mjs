// One request handler over everything the stand-in answers.
// @ts-check
import { Accounts } from './accounts.mjs';
import { Problem, readBody, Routes } from './http.mjs';
import { Market } from './market.mjs';
import { Profiles } from './profiles.mjs';
import { Services } from './services.mjs';
import { SignIn } from './sign-in.mjs';
import { TestApi } from './test-api.mjs';

/**
 * @param {{ url: string, app?: string, clientSecret?: string, features?: string[], limits?: Record<string, number | null> }} settings
 * @returns {import('node:http').RequestListener}
 */
export function createApp({
  url,
  app = 'caxadia',
  clientSecret = 'test-only',
  features = [],
  limits = {},
}) {
  const accounts = new Accounts({ app, features, limits });
  const signIn = new SignIn({ accounts, url, clientSecret });
  const profiles = new Profiles(accounts);
  const market = new Market(accounts);
  const services = new Services({ accounts, signIn, profiles, market, url });
  const test = new TestApi({ accounts, signIn, services, profiles, market });
  const routes = new Routes().add(signIn.routes()).add(services.routes()).add(test.routes());

  /** @param {import('node:http').IncomingMessage} req @returns {Promise<import('./http.mjs').Reply>} */
  async function answer(req) {
    const method = req.method === 'HEAD' ? 'GET' : (req.method ?? 'GET');
    const address = new URL(req.url ?? '/', `http://${req.headers.host}`);
    const body = await readBody(req);
    if (address.pathname.startsWith('/v1/')) {
      const outage = test.observe(method, address.pathname + address.search, body);
      if (outage) return outage;
    }
    const { handler, params } = routes.find(method, address.pathname);
    return (
      handler({
        method,
        url: address,
        params,
        query: Object.fromEntries(address.searchParams),
        body,
        headers: req.headers,
      }) ?? { status: 204 }
    );
  }

  return async (req, res) => {
    // The browser reads discovery, keys and tokens from the app's origin.
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') return void res.writeHead(204).end();
    /** @type {import('./http.mjs').Reply} */
    let reply;
    let type = 'application/json';
    try {
      reply = await answer(req);
    } catch (error) {
      const problem =
        error instanceof Problem ? error : new Problem(500, 'internal', String(error));
      reply = {
        status: problem.status,
        body: {
          type: `${url}/problems/${problem.code}`,
          code: problem.code,
          title: problem.message,
          status: problem.status,
          ...problem.extra,
        },
      };
      type = 'application/problem+json';
    }
    if (reply.html) type = 'text/html; charset=utf-8';
    if (reply.jpeg) type = 'image/jpeg';
    const content =
      reply.html ??
      reply.jpeg ??
      (reply.body === undefined ? undefined : JSON.stringify(reply.body));
    res
      .writeHead(reply.status ?? 200, {
        ...reply.headers,
        ...(content !== undefined && { 'Content-Type': type }),
      })
      .end(content);
  };
}
