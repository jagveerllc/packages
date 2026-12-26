#!/usr/bin/env node
// Writes the staging copy of a built site: the same files, with every link to one of our hosts
// pointed at that host in the staging environment.
// This file is a copy: change it in the shared packages' repository (shared/), whose tools/repos.py keeps every copy the same.
//
//   node scripts/env-links.mjs <dist dir> <staging dir>
//
// Each site image carries both builds: nginx serves the staging copy on staging.<domain> and the
// build itself on every other host, production's included. So a page on staging.jagveer.com links
// staging.chaox.io, app.staging.chaox.io and account.staging.jagveer.com, and the same image in
// production links chaox.io, app.chaox.io and account.jagveer.com. Staging puts `staging.` before
// the apex (the infrastructure repository's hostnames) and has no www. hosts:
//   https://chaox.io/pricing/     -> https://staging.chaox.io/pricing/
//   https://app.chaox.io          -> https://app.staging.chaox.io
//   https://account.jagveer.com/x -> https://account.staging.jagveer.com/x
//   https://www.jagveer.com       -> https://staging.jagveer.com
// Other hosts (the blog, GitHub, schema.org) and email addresses stay as they are.
//
// Text files (HTML, XML, JSON, scripts, styles, plain text, SVG, web manifests) are rewritten;
// everything else (images, fonts, Pagefind's compressed index) is copied as it is. The script fails,
// and writes nothing, when:
// - the build already links a staging host: it was built for the wrong environment;
// - a script builds an https:// URL from parts (`https://app.${domain}`, "https://" + host), which
//   no rewrite can find: write our URLs out in full, as data (products.json's `site` and `app`);
// - a link to one of our production hosts is left in a form this script doesn't rewrite
//   (protocol-relative, escaped or percent-encoded).
// A new production domain goes into DOMAINS (marketing's tests check products.json against it).
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Our production apex domains: the company site, the portfolio and the product sites. */
export const DOMAINS = ['jagveer.com', 'jagveersingh.com', 'chaox.io', 'arxtic.ai', 'biostox.ai', 'caxadia.com', 'ayrport.com', 'xygnal.ai'];

/** Files read as UTF-8 text and rewritten. */
export const TEXT_EXTENSIONS = new Set(['.html', '.htm', '.xml', '.txt', '.json', '.webmanifest', '.js', '.mjs', '.cjs', '.css', '.svg', '.md']);
const SCRIPT_EXTENSIONS = new Set(['.js', '.mjs', '.cjs']);

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const APEX = `(${DOMAINS.map(escapeRe).join('|')})`;
// The host ends at the apex: not "chaox.io.example" or "chaox.iox". A sentence's full stop may follow.
const END = '(?![a-z0-9-]|\\.[a-z0-9])';
// https://, then any subdomain labels, then one of our apexes.
const URL_RE = () => new RegExp(`https://((?:[a-z0-9-]+\\.)*?)${APEX}${END}`, 'gi');
// The same host after // in any spelling: plain (also protocol-relative), JSON-escaped, percent-encoded.
const ANY_SPELLING_RE = () => new RegExp(`(?://|\\\\/\\\\/|%2F%2F)((?:[a-z0-9-]+\\.)*?)${APEX}${END}`, 'gi');
// An https:// URL whose host continues in code: `https://${…}`, "https://app."+…, 'https://'.
const BUILT_URL_RE = /https:\/\/(?:[a-z0-9-]+\.)*(?:\$\{|["'`])/gi;

const isStaging = (labels) => /(^|\.)staging\.$/i.test(labels);

/** The staging host for a production host's subdomain labels ("", "app.", "www.") and apex. */
export function stagingHost(labels, apex) {
  const sub = labels.toLowerCase() === 'www.' ? '' : labels;
  return `${sub}staging.${apex}`;
}

/** Points every https:// link to one of our production hosts in `text` at its staging host. */
export function retarget(text) {
  let count = 0;
  const out = text.replace(URL_RE(), (match, labels, apex) => {
    if (isStaging(labels)) return match;
    count += 1;
    return `https://${stagingHost(labels, apex)}`;
  });
  return { text: out, count };
}

/** Problems with one file's text before it is rewritten (the build's own) and after (the copy's). */
export function problems(name, before, after) {
  const found = [];
  const line = (text, index) => text.slice(0, index).split('\n').length;
  for (const m of before.matchAll(URL_RE())) {
    if (isStaging(m[1])) found.push(`${name}:${line(before, m.index)}: links ${m[0]}, a staging host, in the production build`);
  }
  if (SCRIPT_EXTENSIONS.has(extname(name).toLowerCase())) {
    for (const m of before.matchAll(BUILT_URL_RE)) {
      found.push(`${name}:${line(before, m.index)}: "${m[0]}" builds a URL from parts; write the URL out in full`);
    }
  }
  for (const m of after.matchAll(ANY_SPELLING_RE())) {
    if (!isStaging(m[1])) found.push(`${name}:${line(after, m.index)}: "${m[0]}" still names a production host`);
  }
  return found;
}

function* files(dir) {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else yield path;
  }
}

/** Writes `stagingDir` from `distDir`. Returns the number of links pointed at staging hosts. */
export function writeStagingCopy(distDir, stagingDir) {
  const from = resolve(distDir);
  const to = resolve(stagingDir);
  if (!existsSync(from) || !statSync(from).isDirectory()) throw new Error(`${distDir} is not a directory`);
  if (to === from || to.startsWith(from + sep) || from.startsWith(to + sep)) {
    throw new Error('the staging copy must be outside the build, and the build outside it');
  }
  // Written next to its destination, then moved into place, so a failure leaves no partial copy.
  const scratch = `${to}.tmp`;
  rmSync(scratch, { recursive: true, force: true });
  const found = [];
  let links = 0;
  for (const file of files(from)) {
    const rel = relative(from, file).split(sep).join('/');
    const target = join(scratch, rel);
    mkdirSync(dirname(target), { recursive: true });
    if (!TEXT_EXTENSIONS.has(extname(file).toLowerCase())) {
      copyFileSync(file, target);
      continue;
    }
    const text = readFileSync(file, 'utf8');
    const result = retarget(text);
    found.push(...problems(rel, text, result.text));
    links += result.count;
    writeFileSync(target, result.text);
  }
  if (found.length) {
    rmSync(scratch, { recursive: true, force: true });
    throw new Error(`${found.length} problem(s):\n  ${found.slice(0, 50).join('\n  ')}`);
  }
  rmSync(to, { recursive: true, force: true });
  if (!existsSync(scratch)) mkdirSync(scratch, { recursive: true });
  renameSync(scratch, to);
  return links;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [distDir, stagingDir, ...rest] = process.argv.slice(2);
  if (!distDir || !stagingDir || rest.length) {
    console.error('usage: node scripts/env-links.mjs <dist dir> <staging dir>');
    process.exit(2);
  }
  try {
    const links = writeStagingCopy(distDir, stagingDir);
    console.error(`env-links: ${stagingDir}: ${links} links point at staging hosts`);
  } catch (err) {
    console.error(`env-links: ${err.message}`);
    process.exit(1);
  }
}
