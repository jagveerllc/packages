// The identity provider: discovery, a sign-in page without passwords, authorization code with PKCE, refresh tokens that
// work once, sign-out, and the app's service client.
// @ts-check
import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { Problem } from './http.mjs';

const COOKIE = 'test_accounts_session';
const ACCESS_SECONDS = 300;
const CODE_SECONDS = 60;
// Claims that only one app's access tokens carry.
const CLAIMS = { caxadia: { caxadia_actor: 'human' } };

const random = () => randomBytes(24).toString('base64url');
const seconds = () => Math.floor(Date.now() / 1000);
/** @param {string} text */
const escape = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** @param {string} title @param {string} content */
const page = (title, content) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title>\n${content}</html>`;
/** @param {string} code @param {string} [detail] @returns {import('./http.mjs').Reply} */
const oauthError = (code, detail) => ({
  status: code === 'invalid_client' ? 401 : 400,
  body: { error: code, error_description: detail },
});

export class SignIn {
  #key = generateKeyPairSync('rsa', { modulusLength: 2048 });
  #kid = random();
  /** @type {Map<string, { sub: string, authTime: number }>} */ #sessions = new Map();
  /** @type {Map<string, { session: string, nonce?: string, redirect: string, challenge: string, until: number }>} */ #codes =
    new Map();
  /** @type {Map<string, string>} refresh token to session */ #refresh = new Map();
  /** @type {Set<string>} */ #service = new Set();

  /** @param {{ accounts: import('./accounts.mjs').Accounts, url: string, clientSecret: string }} settings */
  constructor({ accounts, url, clientSecret }) {
    this.accounts = accounts;
    this.url = url;
    this.clientSecret = clientSecret;
  }

  /** @returns {Record<string, import('./http.mjs').Handler>} */
  routes() {
    return {
      'GET /.well-known/openid-configuration': ({ url }) => ({
        body: {
          // The browser's address, and for the app's server the one it asked: they differ inside Compose.
          issuer: this.url,
          authorization_endpoint: `${this.url}/authorize`,
          end_session_endpoint: `${this.url}/logout`,
          token_endpoint: `${url.origin}/token`,
          jwks_uri: `${url.origin}/jwks`,
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token', 'client_credentials'],
          code_challenge_methods_supported: ['S256'],
          scopes_supported: ['openid', 'profile', 'email'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
        },
      }),
      'GET /jwks': () => ({
        body: {
          keys: [
            {
              ...this.#key.publicKey.export({ format: 'jwk' }),
              kid: this.#kid,
              alg: 'RS256',
              use: 'sig',
            },
          ],
        },
      }),
      'GET /authorize': (request) => this.#authorize(request),
      'POST /authorize': (request) => {
        const session = this.#start(
          this.accounts.addPerson({
            username: String(request.body.username ?? '')
              .trim()
              .toLowerCase(),
          }).sub
        );
        const reply = this.#code(request.query, session);
        return {
          ...reply,
          headers: {
            ...reply.headers,
            'Set-Cookie': `${COOKIE}=${session}; Path=/; HttpOnly; SameSite=Lax`,
          },
        };
      },
      'GET /logout': ({ query, headers }) => {
        this.#sessions.delete(this.#cookie(headers) ?? '');
        const hinted = /** @type {any} */ (this.#read(query['id_token_hint']))?.sid;
        if (hinted) this.#sessions.delete(hinted);
        const back = query['post_logout_redirect_uri']
          ? this.#local(query['post_logout_redirect_uri'])
          : new URL(this.url);
        if (query['state']) back.searchParams.set('state', query['state']);
        return {
          status: 302,
          headers: { Location: back.href, 'Set-Cookie': `${COOKIE}=; Path=/; Max-Age=0` },
        };
      },
      'POST /token': ({ body, headers }) => this.#token(body, headers),
      // The one page of the account center that an app sends someone to and waits for.
      'GET /welcome': ({ query, headers }) => {
        const { workspace, back } = this.#welcome(query, headers);
        return {
          html: page(
            'Choose your handle',
            workspace.chosen
              ? `<h1>You're @${escape(workspace.slug)}</h1><p><a href="${escape(back.href)}">Continue</a></p>`
              : `<h1>Choose your handle</h1><form method="post"><label>Handle <input name="handle" autocomplete="off" autofocus required></label>
<button>Continue</button></form>`
          ),
        };
      },
      'POST /welcome': ({ query, headers, body }) => {
        const { workspace, back } = this.#welcome(query, headers);
        this.accounts.change(workspace.id, { slug: String(body.handle ?? '').trim() });
        return { status: 303, headers: { Location: back.href } };
      },
    };
  }

  /** Tokens for a person without the browser, in a session of their own. @param {string} sub */
  tokens(sub) {
    return this.#issue(this.#start(sub));
  }

  /** Ends every session of a person, as an expiry or a sign-out elsewhere would. @param {string} sub */
  endSessions(sub) {
    for (const [id, session] of this.#sessions) if (session.sub === sub) this.#sessions.delete(id);
  }

  /** Refuses a call that isn't from the app's service client. @param {string | undefined} authorization */
  requireService(authorization) {
    if (!this.#service.has(authorization?.replace(/^Bearer /, '') ?? ''))
      throw new Problem(401, 'unauthorized', 'Unauthorized');
  }

  /** @param {import('./http.mjs').Request} request @returns {import('./http.mjs').Reply} */
  #authorize({ query, headers, url }) {
    this.#check(query);
    const session = this.#cookie(headers);
    if (session && this.#sessions.has(session) && query['prompt'] !== 'login')
      return this.#code(query, session);
    if (query['prompt'] === 'none') return this.#back(query, { error: 'login_required' });
    const people = [...this.accounts.people.values()].map(
      (p) => `<option value="${escape(p.username)}">${escape(p.name)}</option>`
    );
    return {
      html: page(
        'Sign in',
        `<h1>Sign in</h1><p>For tests only. A new username makes a new person.</p>
<form method="post" action="${escape(url.pathname + url.search)}">
<label>Username <input name="username" list="people" autocomplete="off" autofocus required pattern="[A-Za-z0-9][A-Za-z0-9._\\-]*"></label>
<datalist id="people">${people.join('')}</datalist> <button>Sign in</button></form>`
      ),
    };
  }

  /** @param {Record<string, string>} query @param {import('node:http').IncomingHttpHeaders} headers */
  #welcome(query, headers) {
    const person = this.#person(this.#cookie(headers) ?? '');
    if (!person) throw new Problem(401, 'unauthorized', 'Sign in first');
    return {
      workspace: this.accounts.workspace(this.accounts.profileId(person.sub)),
      back: this.#local(query['return']),
    };
  }

  /** @param {Record<string, string>} query */
  #check(query) {
    const wrong = (/** @type {string} */ detail) =>
      new Problem(400, 'invalid-request', 'The sign-in request is not valid', { detail });
    if (query['client_id'] !== this.accounts.app)
      throw wrong(`client_id must be ${this.accounts.app}`);
    this.#local(query['redirect_uri']);
    if (query['response_type'] !== 'code') throw wrong('response_type must be code');
    if (!query['code_challenge'] || query['code_challenge_method'] !== 'S256')
      throw wrong('PKCE with S256 is required');
  }

  /** Only this machine's apps: this server must never be mistaken for a real one. @param {string | undefined} address */
  #local(address) {
    const url = URL.canParse(address ?? '') ? new URL(address ?? '') : null;
    if (!url || !/^(localhost|127\.0\.0\.1|(.+\.)?localhost)$/.test(url.hostname))
      throw new Problem(400, 'invalid-request', 'The redirect address must be on localhost');
    return url;
  }

  /** @param {Record<string, string>} query @param {string} session @returns {import('./http.mjs').Reply} */
  #code(query, session) {
    this.#check(query);
    const code = random();
    this.#codes.set(code, {
      session,
      nonce: query['nonce'],
      redirect: query['redirect_uri'],
      challenge: query['code_challenge'],
      until: seconds() + CODE_SECONDS,
    });
    return this.#back(query, { code });
  }

  /** @param {Record<string, string>} query @param {Record<string, string>} answer @returns {import('./http.mjs').Reply} */
  #back(query, answer) {
    const back = this.#local(query['redirect_uri']);
    for (const [name, value] of Object.entries({
      ...answer,
      iss: this.url,
      ...(query['state'] && { state: query['state'] }),
    }))
      back.searchParams.set(name, value);
    return { status: 303, headers: { Location: back.href } };
  }

  /** @param {any} body @param {import('node:http').IncomingHttpHeaders} headers @returns {import('./http.mjs').Reply} */
  #token(body, headers) {
    if (body.grant_type === 'client_credentials') {
      const basic = headers.authorization?.startsWith('Basic ')
        ? Buffer.from(headers.authorization.slice(6), 'base64')
            .toString()
            .split(':')
            .map(decodeURIComponent)
        : null;
      const [id, secret] = basic ?? [body.client_id, body.client_secret];
      if (id !== `${this.accounts.app}-service` || secret !== this.clientSecret)
        return oauthError('invalid_client');
      const token = this.#sign({
        sub: id,
        azp: id,
        aud: 'accounts-api',
        typ: 'Bearer',
      });
      this.#service.add(token);
      return { body: { access_token: token, token_type: 'Bearer', expires_in: ACCESS_SECONDS } };
    }
    if (body.client_id !== this.accounts.app) return oauthError('invalid_client');
    if (body.grant_type === 'authorization_code') {
      const grant = this.#codes.get(body.code);
      this.#codes.delete(body.code);
      const challenge = createHash('sha256')
        .update(String(body.code_verifier ?? ''))
        .digest('base64url');
      if (
        !grant ||
        grant.until < seconds() ||
        grant.redirect !== body.redirect_uri ||
        grant.challenge !== challenge
      )
        return oauthError('invalid_grant', 'The code is not valid');
      return { body: this.#issue(grant.session, grant.nonce) };
    }
    if (body.grant_type === 'refresh_token') {
      const session = this.#refresh.get(body.refresh_token);
      this.#refresh.delete(body.refresh_token);
      if (!session || !this.#person(session))
        return oauthError('invalid_grant', 'The session has ended');
      return { body: this.#issue(session) };
    }
    return oauthError('unsupported_grant_type');
  }

  /** @param {string} sub */
  #start(sub) {
    const id = random();
    this.#sessions.set(id, { sub, authTime: seconds() });
    return id;
  }

  /** @param {string} session */
  #person(session) {
    return this.accounts.people.get(this.#sessions.get(session)?.sub ?? '');
  }

  /** @param {string} session @param {string} [nonce] */
  #issue(session, nonce) {
    const person = this.#person(session);
    if (!person) throw new Problem(400, 'invalid-request', 'The session has ended');
    const { app } = this.accounts;
    const workspaces = this.accounts.claim(person.sub);
    for (const { id } of workspaces) this.accounts.known.add(id);
    const who = {
      sub: person.sub,
      azp: app,
      sid: session,
      auth_time: this.#sessions.get(session)?.authTime,
      name: person.name,
      preferred_username: person.username,
      email: person.email,
      email_verified: person.emailVerified,
    };
    const refresh = random();
    this.#refresh.set(refresh, session);
    return {
      access_token: this.#sign({
        ...who,
        aud: app,
        typ: 'Bearer',
        scope: 'openid profile email',
        ...(person.ready && { workspaces }),
        ...CLAIMS[/** @type {keyof typeof CLAIMS} */ (app)],
      }),
      id_token: this.#sign({ ...who, aud: app, typ: 'ID', ...(nonce && { nonce }) }),
      refresh_token: refresh,
      token_type: 'Bearer',
      expires_in: ACCESS_SECONDS,
      scope: 'openid profile email',
    };
  }

  /** @param {object} claims */
  #sign(claims) {
    const part = (/** @type {object} */ value) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    const text = `${part({ alg: 'RS256', typ: 'JWT', kid: this.#kid })}.${part({ iss: this.url, iat: seconds(), exp: seconds() + ACCESS_SECONDS, jti: random(), ...claims })}`;
    return `${text}.${createSign('RSA-SHA256').update(text).sign(this.#key.privateKey, 'base64url')}`;
  }

  /** The claims of one of our own tokens (a hint, so without checking it). @param {string | undefined} token */
  #read(token) {
    try {
      return JSON.parse(Buffer.from(token?.split('.')[1] ?? '', 'base64url').toString());
    } catch {
      return null;
    }
  }

  /** @param {import('node:http').IncomingHttpHeaders} headers */
  #cookie(headers) {
    return headers.cookie
      ?.split('; ')
      .find((c) => c.startsWith(`${COOKIE}=`))
      ?.slice(COOKIE.length + 1);
  }
}
