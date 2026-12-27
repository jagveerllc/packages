#!/usr/bin/env node
// This file is a copy: change it in the shared packages' repository (shared/), whose tools/repos.py keeps every copy the same.
//
// The quality audit of one running site (scripts/quality/README.md). Starting at / (and the pages
// listed in budgets.json and the sitemap), it loads every page the site links to in headless Chrome
// and checks, per page:
//   - accessibility: axe-core (WCAG 2.2 A and AA plus best practices) at a desktop and a phone width;
//   - links: every same-origin link answers (a page 200, an asset below 400), every #fragment exists
//     on its page (only a warning under /docs/, whose text comes from the product repositories), and
//     an internal link that redirects is a warning; external links are listed, and fetched with
//     --external;
//   - errors: no uncaught exception, console error, Content-Security-Policy violation or failed
//     same-origin request; a request to another origin is a warning;
//   - page weight: the bytes transferred on first load against the site's budget (total and script);
//   - reflow (WCAG 1.4.10): at 320 CSS pixels wide the page doesn't scroll sideways (only a warning
//     under /docs/, like fragments);
//   - a non-empty <title> and <html lang>.
// Then it runs Lighthouse (mobile and desktop) on the site's main pages against minimum category
// scores, and takes Playwright screenshots of the main pages (desktop and phone, and the first screen
// in forced colors, Windows high contrast) for review.
//
//   node scripts/quality/audit.mjs --site <site> --base <url> [options]
//   node scripts/quality/audit.mjs --site <site> --dist <dir> [--spa] [options]   (serves a build folder)
//
// Options: --budgets <file> (default: budgets.json next to this script), --out <dir> (default:
// quality-report/<site>), --no-lighthouse, --no-screenshots, --external, --concurrency <n> (4).
// Chrome: $CHROME, else the usual Linux and macOS locations. Writes <out>/report.md, report.json,
// screenshots/ and lighthouse/, and exits 1 when a check fails.
//
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createGzip } from 'node:zlib';
import { chromium } from 'playwright-core';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const { values: args } = parseArgs({
  options: {
    site: { type: 'string' },
    base: { type: 'string' },
    dist: { type: 'string' },
    spa: { type: 'boolean', default: false },
    budgets: { type: 'string', default: join(here, 'budgets.json') },
    out: { type: 'string' },
    'no-lighthouse': { type: 'boolean', default: false },
    'no-screenshots': { type: 'boolean', default: false },
    external: { type: 'boolean', default: false },
    concurrency: { type: 'string', default: '4' },
  },
});
const usage = 'usage: audit.mjs --site <site> (--base <url> | --dist <dir> [--spa]) [--budgets f] [--out d] [--no-lighthouse] [--no-screenshots] [--external]';
if (!args.site || !!args.base === !!args.dist) {
  console.error(usage);
  process.exit(2);
}

const budgetFile = JSON.parse(readFileSync(args.budgets, 'utf8'));
const siteBudget = budgetFile.sites?.[args.site];
if (!siteBudget) {
  console.error(`audit: ${args.budgets} has no budget for "${args.site}"`);
  process.exit(2);
}
const budget = { ...budgetFile.defaults, ...siteBudget };
budget.lighthouse = { ...budgetFile.defaults?.lighthouse, ...siteBudget.lighthouse };
const mainPages = budget.pages ?? ['/'];
const out = resolve(args.out ?? join('quality-report', args.site));
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const chrome = [
  process.env.CHROME,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/opt/pw-browsers/chromium/chrome-linux/chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((p) => p && existsSync(p));
if (!chrome) {
  console.error('audit: no Chrome found (set CHROME)');
  process.exit(1);
}

// ---------------------------------------------------------------------------------------------
// --dist: a small static server that answers like the sites' nginx: /path/ is path/index.html,
// /path is the file or a 301 to /path/, anything else 404.html or 404/index.html (404) or, with
// --spa, index.html. --spa is for the Angular sites, whose nginx serves /path/index.html for /path
// (try_files $uri/) without a redirect, and answers anything else with their 404 page when they
// have one (prerendered) or index.html.
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain', '.xml': 'application/xml',
  '.wasm': 'application/wasm', '.pf_meta': 'application/octet-stream',
};
async function serveDist(dir, spa) {
  const root = resolve(dir);
  const isFile = (p) => existsSync(p) && statSync(p).isFile();
  // Text is gzipped, as nginx does, so page weights are close to what the image serves.
  const GZIP = /^(text\/|application\/(json|xml)|image\/svg)/;
  const answer = (req, res, status, file) => {
    const type = TYPES[extname(file)] ?? 'application/octet-stream';
    if (/\bgzip\b/.test(req.headers['accept-encoding'] ?? '') && GZIP.test(type)) {
      res.writeHead(status, { 'content-type': type, 'content-encoding': 'gzip', vary: 'Accept-Encoding' });
      createReadStream(file).pipe(createGzip()).pipe(res);
    } else {
      res.writeHead(status, { 'content-type': type });
      createReadStream(file).pipe(res);
    }
  };
  const server = createServer((req, res) => {
    const send = (...file) => answer(req, res, ...file);
    let path;
    try {
      path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch {
      // As nginx answers a link with a broken `%`.
      return res.writeHead(400).end();
    }
    const file = normalize(join(root, path));
    if (!file.startsWith(root + sep)) return res.writeHead(400).end();
    if (path.endsWith('/') && isFile(join(file, 'index.html'))) return send(200, join(file, 'index.html'));
    if (!path.endsWith('/') && isFile(file)) return send(200, file);
    if (!path.endsWith('/') && isFile(join(file, 'index.html'))) {
      if (spa) return send(200, join(file, 'index.html'));
      return res.writeHead(301, { location: `${path}/` }).end();
    }
    for (const page of ['404.html', '404/index.html']) if (isFile(join(root, page))) return send(404, join(root, page));
    if (spa) return send(200, join(root, 'index.html'));
    res.writeHead(404).end('not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

let server;
let base = args.base?.replace(/\/$/, '');
if (args.dist) ({ server, base } = await serveDist(args.dist, args.spa));
const origin = new URL(base).origin;

// ---------------------------------------------------------------------------------------------
const failures = [];
const warnings = [];
const fail = (page, msg) => failures.push({ page, msg });
const warn = (page, msg) => warnings.push({ page, msg });

/** Paths that are pages rather than files: no extension, or .html. */
const isPagePath = (p) => p.endsWith('/') || !/\.[a-z0-9]+$/i.test(p) || p.endsWith('.html');
const isDocs = (p) => p.startsWith('/docs/');
const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
// Known exceptions, each with its reason: { rule, target (a regular expression on axe's selector),
// path (a page, or a prefix ending in /), reason }. A missing target or path matches every one.
const axeIgnore = [...(budgetFile.defaults?.axeIgnore ?? []), ...(siteBudget.axeIgnore ?? [])];
const ignored = (rule, target, path) =>
  axeIgnore.some(
    (i) =>
      i.rule === rule &&
      (!i.target || new RegExp(i.target).test(target)) &&
      (!i.path || i.path === path || (i.path.endsWith('/') && path.startsWith(i.path))),
  );
const allowedOrigins = new Set(budget.allowedOrigins ?? []);

const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });

/** Pages to visit: path -> { expect, from:Set }. */
const pages = new Map();
const queue = [];
function enqueue(path, from, expect = 200) {
  if (!pages.has(path)) {
    pages.set(path, { expect, from: new Set(), result: null });
    queue.push(path);
  }
  if (from) pages.get(path).from.add(from);
}
/** Same-origin non-page links: path -> Set(source pages). */
const assets = new Map();
/** External links: href -> Set(source pages). */
const externals = new Map();
/** Fragment links: path -> Map(fragment -> Set(source pages)). */
const fragments = new Map();

enqueue('/', null);
for (const p of mainPages) enqueue(p, null);
if (budget.notFound) enqueue(budget.notFound, null, 404);
for (const p of await sitemapPaths()) enqueue(p, null);

async function sitemapPaths() {
  const found = [];
  const ctx = await browser.newContext();
  try {
    const index = await ctx.request.get(`${base}/sitemap-index.xml`);
    if (!index.ok()) return found;
    const maps = [...(await index.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
    for (const map of maps) {
      const res = await ctx.request.get(`${base}${map}`);
      if (!res.ok()) {
        fail(map, `sitemap ${map} answers ${res.status()}`);
        continue;
      }
      found.push(...[...(await res.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname));
    }
  } finally {
    await ctx.close();
  }
  return found;
}

/**
 * Scrolls through the page so scroll-triggered content (reveals, lazy images) is shown. Each jump is instant: with
 * the sites' smooth scrolling the page would still be moving when the next check measures it.
 */
async function scrollThrough(page) {
  await page.evaluate(async () => {
    const jump = (top) => window.scrollTo({ top, behavior: 'instant' });
    const step = Math.max(200, Math.floor(window.innerHeight * 0.8));
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      jump(y);
      await new Promise((r) => setTimeout(r, 60));
    }
    jump(0);
    await new Promise((r) => setTimeout(r, 300));
  });
}

async function settle(page) {
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
  await page.evaluate(() => document.fonts?.ready);
}

// Chrome cancels the requests in flight when the machine's network interfaces change
// (net::ERR_NETWORK_CHANGED). In CI the audit shares the host network with steps that start and stop
// containers, so a page that loses a request that way is visited again, up to VISIT_TRIES times, and
// only its last visit's findings count.
const NETWORK_CHANGED = 'net::ERR_NETWORK_CHANGED';
const VISIT_TRIES = 3;

async function visit(path) {
  for (let attempt = 1; ; attempt++) {
    const found = [];
    const state = { networkChanged: false };
    const record = (list) => (page, msg) => found.push([list, { page, msg }]);
    const retry = () => state.networkChanged && attempt < VISIT_TRIES;
    try {
      await visitOnce(path, record(failures), record(warnings), state);
    } catch (e) {
      if (!retry()) {
        for (const [list, item] of found) list.push(item);
        throw e;
      }
    }
    if (retry()) {
      console.log(`again ${path}: Chrome dropped a request (${NETWORK_CHANGED})`);
      continue;
    }
    for (const [list, item] of found) list.push(item);
    return;
  }
}

/** One visit of a page; fail and warn record its findings, which visit() keeps or drops. */
async function visitOnce(path, fail, warn, state) {
  const entry = pages.get(path);
  const result = { path, status: 0, title: '', bytes: 0, byType: {}, axe: [], ids: [], requests: 0 };
  entry.result = result;
  const ctx = await browser.newContext({ ...VIEWPORTS.desktop, reducedMotion: 'no-preference' });
  await ctx.addInitScript(() => {
    window.__qualityCsp = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      window.__qualityCsp.push(`${e.effectiveDirective} blocked ${e.blockedURI || 'inline'} (${e.sourceFile || ''}:${e.lineNumber || 0})`),
    );
  });
  const page = await ctx.newPage();
  const sizes = [];
  page.on('pageerror', (e) => fail(path, `uncaught exception: ${e.message.split('\n')[0]}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) fail(path, `console error: ${m.text().slice(0, 200)}`);
  });
  page.on('requestfailed', (r) => {
    if (r.failure()?.errorText === 'net::ERR_ABORTED') return;
    if (r.failure()?.errorText === NETWORK_CHANGED) state.networkChanged = true;
    const o = new URL(r.url()).origin;
    (o === origin || !allowedOrigins.has(o) ? fail : warn)(path, `request failed: ${r.url()} (${r.failure()?.errorText})`);
  });
  page.on('requestfinished', (r) => sizes.push(r));
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (r.request().isNavigationRequest() && r.request().frame() === page.mainFrame()) return;
    if (u.origin !== origin && /^https?:$/.test(u.protocol)) {
      if (!allowedOrigins.has(u.origin)) fail(path, `requests ${u.origin}, which budgets.json doesn't list in allowedOrigins (${u.pathname})`);
    }
    else if (u.origin === origin && r.status() >= 400) fail(path, `${u.pathname} answers ${r.status()}`);
  });

  let response;
  try {
    response = await page.goto(`${base}${path}`, { waitUntil: 'load', timeout: 30000 });
  } catch (e) {
    if (e.message.includes(NETWORK_CHANGED)) state.networkChanged = true;
    fail(path, `does not load: ${e.message.split('\n')[0]}`);
    await ctx.close();
    return;
  }
  result.status = response?.status() ?? 0;
  if (result.status !== entry.expect) fail(path, `answers ${result.status}, expected ${entry.expect} (linked from ${[...entry.from].slice(0, 3).join(', ') || 'seed'})`);
  if (response?.request().redirectedFrom()) warn(path, `redirects to ${new URL(response.url()).pathname} (linked from ${[...entry.from].slice(0, 3).join(', ')})`);
  await settle(page);
  const finalPath = new URL(page.url()).pathname;
  if (new URL(page.url()).origin === origin && finalPath.replace(/\/$/, '') !== new URL(response?.url() ?? page.url()).pathname.replace(/\/$/, '')) {
    fail(path, `the app moved to ${finalPath}: the route doesn't exist (linked from ${[...entry.from].slice(0, 3).join(', ') || 'seed'})`);
  }

  // Page weight: what the first view transfers (headers and encoded bodies).
  for (const r of sizes) {
    const s = await r.sizes().catch(() => null);
    if (!s) continue;
    const n = s.responseBodySize + s.responseHeadersSize;
    result.bytes += n;
    result.byType[r.resourceType()] = (result.byType[r.resourceType()] ?? 0) + n;
    result.requests++;
  }
  sizes.length = 0;

  await scrollThrough(page);
  const info = await page.evaluate(() => ({
    title: document.title.trim(),
    baseURI: document.baseURI,
    lang: document.documentElement.getAttribute('lang') ?? '',
    ids: [...document.querySelectorAll('[id],a[name]')].map((e) => e.id || e.getAttribute('name')),
    links: [...document.querySelectorAll('a[href],area[href]')].map((a) => a.getAttribute('href')),
    resources: [
      ...[...document.querySelectorAll('link[href]')]
        .filter((l) => !/\b(preconnect|dns-prefetch|canonical|alternate|sitemap)\b/i.test(l.rel))
        .map((l) => l.getAttribute('href')),
      ...[...document.querySelectorAll('img[src],script[src],iframe[src],source[src],video[src],audio[src]')].map((e) => e.getAttribute('src')),
      ...[...document.querySelectorAll('img[srcset],source[srcset]')].flatMap((e) =>
        e.getAttribute('srcset').split(',').map((s) => s.trim().split(/\s+/)[0]),
      ),
    ].filter(Boolean),
    csp: window.__qualityCsp,
  }));
  result.title = info.title;
  result.ids = info.ids;
  if (!info.title) fail(path, 'has no <title>');
  if (!info.lang) fail(path, 'has no <html lang>');
  for (const v of info.csp) fail(path, `CSP violation: ${v}`);

  const pageUrl = new URL(info.baseURI);
  for (const href of info.links) {
    let url;
    try {
      url = new URL(href, pageUrl);
    } catch {
      fail(path, `malformed link: ${href}`);
      continue;
    }
    if (url.protocol === 'mailto:' || url.protocol === 'tel:') continue;
    if (!/^https?:$/.test(url.protocol)) {
      fail(path, `link with scheme ${url.protocol} ${href}`);
      continue;
    }
    if (url.origin !== origin) {
      if (!externals.has(url.href)) externals.set(url.href, new Set());
      externals.get(url.href).add(path);
      continue;
    }
    const target = url.pathname;
    if (url.hash.length > 1) {
      if (!fragments.has(target)) fragments.set(target, new Map());
      const f = decodeURIComponent(url.hash.slice(1));
      if (!fragments.get(target).has(f)) fragments.get(target).set(f, new Set());
      fragments.get(target).get(f).add(path);
    }
    if (isPagePath(target)) enqueue(target, path);
    else {
      if (!assets.has(target)) assets.set(target, new Set());
      assets.get(target).add(path);
    }
  }
  for (const src of info.resources) {
    const url = new URL(src, pageUrl);
    if (url.origin === origin && !isPagePath(url.pathname)) {
      if (!assets.has(url.pathname)) assets.set(url.pathname, new Set());
      assets.get(url.pathname).add(path);
    }
  }

  // Accessibility at both widths; the same rule and element reported once.
  const seen = new Set();
  for (const [name, vp] of Object.entries(VIEWPORTS)) {
    if (name !== 'desktop') {
      await page.setViewportSize(vp.viewport);
      await settle(page);
      await scrollThrough(page);
    }
    // A reveal, or a menu that fades at the top of the page, can leave text half transparent when axe checks
    // contrast. Finish every transition first, so axe sees the final colors.
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('.reveal-on-scroll')) el.classList.add('is-visible');
      for (const animation of document.getAnimations()) if (animation instanceof CSSTransition) animation.finish();
    });
    await page.evaluate(axeSource);
    // Experimental rules are left out, as axe and Lighthouse do by default.
    const violations = await page.evaluate((tags) => {
      const rules = Object.fromEntries(window.axe.getRules(['experimental']).map((r) => [r.ruleId, { enabled: false }]));
      return window.axe.run(document, { runOnly: { type: 'tag', values: tags }, rules, resultTypes: ['violations'] }).then((r) => r.violations);
    }, AXE_TAGS);
    for (const v of violations) {
      for (const node of v.nodes) {
        const key = `${v.id} ${node.target.join(' ')}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const item = { rule: v.id, impact: v.impact, help: v.help, target: node.target.join(' '), summary: node.failureSummary?.split('\n').slice(0, 2).join(' '), viewport: name };
        result.axe.push(item);
        if (ignored(v.id, item.target, path)) continue;
        fail(path, `axe ${v.impact} ${v.id} (${name}): ${v.help}: ${item.target}${item.summary ? ` (${item.summary})` : ''}`);
      }
    }
  }

  // Reflow (WCAG 1.4.10): at 320 CSS pixels the page must not scroll sideways. The report names the
  // innermost elements that stick out; one inside a box that scrolls or clips within the page (a code
  // block, a table wrapper) doesn't count.
  await page.setViewportSize({ width: 320, height: 640 });
  await settle(page);
  const reflow = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const scrollWidth = document.documentElement.scrollWidth;
    if (scrollWidth <= width) return null;
    const containedIn = (el) => {
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        if (getComputedStyle(a).overflowX !== 'visible') return a.getBoundingClientRect().right <= width + 0.5;
      }
      return false;
    };
    const out = [...document.body.querySelectorAll('*')].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.right > width + 0.5 && !containedIn(el);
    });
    const name = (el) => el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + [...el.classList].slice(0, 2).map((c) => `.${c}`).join('');
    const innermost = out.filter((el) => !out.some((o) => o !== el && el.contains(o)));
    return { scrollWidth, width, elements: innermost.slice(0, 3).map(name) };
  });
  if (reflow) {
    (isDocs(path) ? warn : fail)(path, `scrolls sideways at 320 px (WCAG 1.4.10): ${reflow.scrollWidth} px wide for ${reflow.width}; sticking out: ${reflow.elements.join(', ') || 'unknown'}`);
  }

  // Page weight budgets.
  const kb = (n) => Math.round(n / 1024);
  // pageKB: per path, or per path prefix ending in /; the longest match wins, else maxPageKB.
  const match = Object.keys(budget.pageKB ?? {})
    .filter((k) => k === path || (k.endsWith('/') && path.startsWith(k)))
    .sort((a, b) => b.length - a.length)[0];
  const pageBudget = match ? budget.pageKB[match] : budget.maxPageKB;
  if (pageBudget && kb(result.bytes) > pageBudget) fail(path, `weighs ${kb(result.bytes)} KB, budget ${pageBudget} KB`);
  const scriptBudget = budget.maxScriptKB;
  if (scriptBudget && kb(result.byType.script ?? 0) > scriptBudget) fail(path, `loads ${kb(result.byType.script)} KB of script, budget ${scriptBudget} KB`);
  await ctx.close();
}

// A small pool: up to --concurrency pages at once; a visit queues the pages it links to.
const concurrency = Math.max(1, Number(args.concurrency) || 4);
let next = 0;
let active = 0;
await new Promise((done) => {
  const pump = () => {
    while (active < concurrency && next < queue.length) {
      const path = queue[next++];
      active++;
      visit(path)
        .catch((e) => {
          fail(path, `audit error: ${e.message.split('\n')[0]}`);
          pages.get(path).result ??= { path, status: 0, axe: [], ids: [], bytes: 0, byType: {} };
        })
        .finally(() => {
          active--;
          console.log(`${pages.get(path).result?.status || '---'} ${path}`);
          if (active === 0 && next >= queue.length) done();
          else pump();
        });
    }
  };
  pump();
});

// Fragments, checked against the ids each page had once rendered.
for (const [target, frags] of fragments) {
  const ids = new Set(pages.get(target)?.result?.ids ?? []);
  for (const [frag, from] of frags) {
    if (frag === 'top' || ids.has(frag)) continue;
    const msg = `#${frag} is not on ${target} (linked from ${[...from].slice(0, 3).join(', ')})`;
    (isDocs(target) ? warn : fail)(target, msg);
  }
}

// Same-origin files (images, styles, downloads) that pages link to.
{
  const ctx = await browser.newContext();
  for (const [asset, from] of assets) {
    const res = await ctx.request.get(`${base}${asset}`, { maxRedirects: 0 }).catch((e) => ({ status: () => 0, e }));
    if (res.status() >= 400 || res.status() === 0) fail(asset, `answers ${res.status()} (linked from ${[...from].slice(0, 3).join(', ')})`);
  }
  // External links: listed always, fetched only with --external (they need the internet; through
  // $HTTPS_PROXY when it is set).
  if (args.external) {
    const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
    const ext = await browser.newContext(proxy ? { proxy: { server: proxy } } : {});
    for (const [href, from] of externals) {
      const res = await ext.request.get(href, { timeout: 15000, maxRedirects: 5, failOnStatusCode: false }).catch((e) => e);
      const status = typeof res.status === 'function' ? res.status() : 0;
      const where = `${href} (linked from ${[...from].slice(0, 3).join(', ')})`;
      if (status === 404 || status === 410 || status >= 500) fail('external', `${where} answers ${status}`);
      else if (status === 0) warn('external', `${where} could not be fetched: ${String(res.message ?? res).split('\n')[0]}`);
      else if (status >= 400) warn('external', `${where} answers ${status}`);
    }
    await ext.close();
  }
  await ctx.close();
}

/** Loads a page for a screenshot, again when Chrome drops the load (NETWORK_CHANGED). */
async function gotoAgain(page, url) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await page.goto(url, { waitUntil: 'load' });
    } catch (e) {
      if (attempt >= VISIT_TRIES || !e.message.includes(NETWORK_CHANGED)) throw e;
    }
  }
}

// Screenshots of the main pages, for review.
const slug = (p) => (p === '/' ? 'home' : p.replace(/^\/|\/$/g, '').replace(/[^a-z0-9]+/gi, '-'));
const screenshots = [];
if (!args['no-screenshots']) {
  mkdirSync(join(out, 'screenshots'), { recursive: true });
  for (const path of mainPages) {
    for (const [name, vp] of Object.entries(VIEWPORTS)) {
      const ctx = await browser.newContext({ ...vp, reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      await gotoAgain(page, `${base}${path}`);
      await settle(page);
      await scrollThrough(page);
      const file = join('screenshots', `${slug(path)}-${name}.png`);
      await page.screenshot({ path: join(out, file), fullPage: true, animations: 'disabled' });
      screenshots.push(file);
      await ctx.close();
    }
    // The first screen in forced colors (Windows high contrast), where states shown only by colour
    // (the selected billing interval, the current page) vanish unless the styles mark them otherwise.
    // Not the full page: Chrome drops the emulation for full-page captures.
    const ctx = await browser.newContext({ ...VIEWPORTS.desktop, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.emulateMedia({ forcedColors: 'active', colorScheme: 'dark' });
    await gotoAgain(page, `${base}${path}`);
    await settle(page);
    const file = join('screenshots', `${slug(path)}-forced-colors.png`);
    await page.screenshot({ path: join(out, file), animations: 'disabled' });
    screenshots.push(file);
    await ctx.close();
  }
}
await browser.close();

// Lighthouse on the main pages, mobile (its default) and desktop, against minimum scores.
const lighthouseScores = [];
if (!args['no-lighthouse']) {
  const { default: lighthouse } = await import('lighthouse');
  const { default: desktopConfig } = await import('lighthouse/core/config/desktop-config.js');
  const chromeLauncher = await import('chrome-launcher');
  mkdirSync(join(out, 'lighthouse'), { recursive: true });
  const launched = await chromeLauncher.launch({ chromePath: chrome, chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu'] });
  // The images keep every host but production out of search engines (X-Robots-Tag: noindex and a
  // robots.txt that disallows everything, nginx.conf), and the audit never runs on the production
  // host, so Lighthouse's is-crawlable would always fail there: it is left out when the site says
  // noindex. The smoke test checks what the production host gets instead.
  const noindex = /noindex/i.test((await fetch(`${base}/`)).headers.get('x-robots-tag') ?? '');
  const flags = { port: launched.port, output: 'html', logLevel: 'error', ...(noindex ? { skipAudits: ['is-crawlable'] } : {}) };
  if (noindex) console.log('lighthouse: the site says noindex on this host, so is-crawlable is skipped');
  try {
    for (const path of budget.lighthouse.pages ?? mainPages) {
      for (const [formFactor, config] of [['mobile', undefined], ['desktop', desktopConfig]]) {
        const minimum = budget.lighthouse[formFactor] ?? {};
        // Performance varies from run to run (a busy runner, fonts from another origin): a page under
        // a minimum gets a second run, and the better one counts.
        const below = (r) => Object.entries(minimum).some(([category, min]) => (r.lhr.categories[category]?.score ?? 0) < min);
        let run = await lighthouse(`${base}${path}`, flags, config);
        if (below(run)) {
          const again = await lighthouse(`${base}${path}`, flags, config);
          if (again.lhr.categories.performance.score > run.lhr.categories.performance.score) run = again;
        }
        const file = join('lighthouse', `${slug(path)}-${formFactor}.html`);
        writeFileSync(join(out, file), run.report);
        const scores = Object.fromEntries(Object.entries(run.lhr.categories).map(([k, c]) => [k, c.score]));
        lighthouseScores.push({ path, formFactor, scores, file });
        for (const [category, min] of Object.entries(minimum)) {
          if ((scores[category] ?? 0) < min) {
            const failed = Object.values(run.lhr.audits)
              .filter((a) => run.lhr.categories[category]?.auditRefs.some((r) => r.id === a.id && r.weight > 0) && a.score !== null && a.score < 1)
              .map((a) => a.id)
              .slice(0, 6);
            fail(path, `Lighthouse ${formFactor} ${category} ${Math.round(scores[category] * 100)}, minimum ${Math.round(min * 100)} (${failed.join(', ')})`);
          }
        }
        console.log(`lighthouse ${formFactor} ${path}: ${Object.entries(scores).map(([k, v]) => `${k} ${Math.round(v * 100)}`).join(', ')}`);
      }
    }
  } finally {
    await launched.kill();
  }
}
server?.close();

// ---------------------------------------------------------------------------------------------
const results = [...pages.values()].map((p) => p.result).filter(Boolean).sort((a, b) => a.path.localeCompare(b.path));
const kb = (n) => `${Math.round(n / 1024)} KB`;
const lines = [
  `# Quality audit: ${args.site}`,
  '',
  `${base}, ${results.length} pages, ${assets.size} linked files, ${externals.size} external links${args.external ? ' (fetched)' : ' (not fetched)'}.`,
  `**${failures.length} failures, ${warnings.length} warnings.**`,
  '',
  '| Page | Status | Weight | Script | Requests | axe |',
  '| --- | --- | --- | --- | --- | --- |',
  ...results.map((r) => `| ${r.path} | ${r.status} | ${kb(r.bytes)} | ${kb(r.byType?.script ?? 0)} | ${r.requests ?? 0} | ${r.axe.length} |`),
  '',
];
if (lighthouseScores.length) {
  const cats = ['performance', 'accessibility', 'best-practices', 'seo'];
  lines.push('## Lighthouse', '', `| Page | Form factor | ${cats.join(' | ')} |`, `| --- | --- | ${cats.map(() => '---').join(' | ')} |`);
  for (const l of lighthouseScores) lines.push(`| ${l.path} | ${l.formFactor} | ${cats.map((c) => Math.round((l.scores[c] ?? 0) * 100)).join(' | ')} |`);
  lines.push('');
}
if (failures.length) lines.push('## Failures', '', ...failures.map((f) => `- ${f.page}: ${f.msg}`), '');
if (warnings.length) lines.push('## Warnings', '', ...[...new Set(warnings.map((w) => `- ${w.page}: ${w.msg}`))], '');
if (externals.size) lines.push('## External links', '', ...[...externals.keys()].sort().map((h) => `- ${h}`), '');
if (screenshots.length) lines.push('## Screenshots', '', ...screenshots.map((s) => `- ${s}`), '');
writeFileSync(join(out, 'report.md'), lines.join('\n'));
writeFileSync(
  join(out, 'report.json'),
  JSON.stringify({ site: args.site, base, failures, warnings, pages: results.map(({ ids, ...r }) => r), lighthouse: lighthouseScores, externals: [...externals.keys()] }, null, 2),
);

for (const w of new Set(warnings.map((w) => `warn ${w.page}: ${w.msg}`))) console.log(w);
for (const f of failures) console.log(`FAIL ${f.page}: ${f.msg}`);
console.log(`${args.site}: ${results.length} pages, ${failures.length} failures, ${warnings.length} warnings; report in ${out}`);
process.exit(failures.length ? 1 : 0);
