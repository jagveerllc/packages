// The few HTTP pieces every part needs: a route table, answers and problem details.
// @ts-check

/**
 * @typedef {{ method: string, url: URL, params: Record<string, string>, query: Record<string, string>, body: any,
 *   headers: import('node:http').IncomingHttpHeaders }} Request
 * @typedef {{ status?: number, body?: unknown, headers?: Record<string, string>, html?: string,
 *   jpeg?: Buffer }} Reply
 * @typedef {(request: Request) => Reply | void} Handler
 */

/** A refusal, answered as problem details with the bare code beside the full type. */
export class Problem extends Error {
  /** @param {number} status @param {string} code @param {string} title @param {object} [extra] */
  constructor(status, code, title, extra = {}) {
    super(title);
    this.status = status;
    this.code = code;
    this.extra = { detail: title, ...extra };
  }
}

/** Finds the handler for a request in a table of `'GET /path/:name': handler`. */
export class Routes {
  /** @type {{ method: string, parts: string[], handler: Handler }[]} */
  #routes = [];

  /** @param {Record<string, Handler>} table */
  add(table) {
    for (const [route, handler] of Object.entries(table)) {
      const [method, path] = route.split(' ');
      this.#routes.push({ method, parts: path.split('/'), handler });
    }
    return this;
  }

  /** @param {string} method @param {string} path @returns {{ handler: Handler, params: Record<string, string> }} */
  find(method, path) {
    const parts = path.split('/');
    let known = false;
    for (const route of this.#routes) {
      if (route.parts.length !== parts.length) continue;
      /** @type {Record<string, string>} */
      const params = {};
      const matches = route.parts.every((part, i) => {
        if (!part.startsWith(':')) return part === parts[i];
        params[part.slice(1)] = decodeURIComponent(parts[i]);
        return parts[i] !== '';
      });
      if (!matches) continue;
      if (route.method === method) return { handler: route.handler, params };
      known = true;
    }
    throw known
      ? new Problem(405, 'method-not-allowed', 'Method not allowed')
      : new Problem(404, 'not-found', 'Not found');
  }
}

/** Reads a JSON or form body; an empty one is {}. @param {import('node:http').IncomingMessage} req */
export async function readBody(req) {
  let text = '';
  for await (const chunk of req) text += chunk;
  if (!text) return {};
  if (req.headers['content-type']?.includes('application/x-www-form-urlencoded'))
    return Object.fromEntries(new URLSearchParams(text));
  try {
    return JSON.parse(text);
  } catch {
    throw new Problem(400, 'invalid-request', 'The body is not JSON');
  }
}

/** @param {unknown} condition @param {string} detail @returns {asserts condition} */
export function valid(condition, detail) {
  if (!condition) throw new Problem(400, 'validation', 'Some values are not valid', { detail });
}
