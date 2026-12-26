// Run against a local, static storybook-static build with CHROME=/path/to/chromium.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { chromium } from 'playwright-core';

const root = resolve('storybook-static');
const mime = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.json': 'application/json',
};
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost/');
    const file = resolve(root, '.' + decodeURIComponent(url.pathname));
    if (!file.startsWith(root + sep)) throw new Error('Outside static build');
    const body = await readFile(file);
    res
      .writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream' })
      .end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const base = 'http://127.0.0.1:' + server.address().port;
// Storybook's own accessibility check is off here: axe refuses to run twice at once.
const story = (id) => `${base}/iframe.html?viewMode=story&id=${id}&globals=a11y.manual:!true`;
const axe = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const WCAG = {
  type: 'tag',
  values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
};

/** What axe finds wrong in one part of the page, a line for each element. */
async function problemsIn(page, selector, runOnly = WCAG) {
  await page.addScriptTag({ path: axe });
  return page.evaluate(
    async ([selector, runOnly]) => {
      const { violations } = await window.axe.run(selector, { runOnly });
      return violations.flatMap((v) =>
        v.nodes.map((n) => `${v.id}: ${n.target} ${n.any.map((a) => a.message).join(' ')}`)
      );
    },
    [selector, runOnly]
  );
}

/** Waits for the colours and sizes that still change. */
const settled = (page) =>
  page.evaluate(async () => {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    await Promise.all(document.getAnimations().map((animation) => animation.finished));
  });

let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
  const { entries } = JSON.parse(await readFile(root + '/index.json', 'utf8'));
  const stories = Object.keys(entries).filter((id) => /^(workspace-|shell-palette--)/.test(id));
  assert.ok(stories.length >= 8);
  for (const id of stories) {
    const page = await browser.newPage({
      viewport: { width: 320, height: 760 },
      reducedMotion: 'reduce',
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    await page.route('**/*', (route) =>
      route
        .request()
        .url()
        .startsWith(base + '/')
        ? route.continue()
        : route.abort()
    );
    await page.goto(story(id));
    await page
      .waitForFunction(
        () =>
          (document.body.classList.contains('sb-show-main') &&
            !!document.querySelector('[role$="dialog"]')) ||
          document.body.classList.contains('sb-show-errordisplay'),
        null,
        { timeout: 15000 }
      )
      .catch(() => {
        throw new Error(id + ': ' + errors.join('\n'));
      });
    await page.waitForLoadState('networkidle');
    if (entries[id].tags.includes('play-fn')) {
      await page
        .waitForSelector('[data-play-completed="true"]', { state: 'attached', timeout: 10000 })
        .catch(() => {
          throw new Error('Play did not finish for ' + id + ': ' + errors.join('\n'));
        });
    }
    const dialog = page.locator('[role$="dialog"]');
    assert.equal(
      await dialog.count(),
      1,
      id + ' ' + (await page.locator('body').innerText()).slice(0, 400)
    );
    const rect = await dialog.boundingBox();
    assert.ok(rect.x >= 0 && rect.x + rect.width <= 321, id);
    assert.equal(
      await dialog.evaluate((node) => getComputedStyle(node.parentElement).position),
      'fixed'
    );
    const problems = await problemsIn(page, '[role$="dialog"]');
    assert.deepEqual(problems, [], id + ':\n' + problems.join('\n'));
    assert.deepEqual(errors, [], id + ': ' + errors.join('\n'));
    await page.close();
    console.log(id + ' passed');
  }

  // The frame of an app, someone's profile and the settings in it, on a phone and on a desktop, with the menus open.
  const shells = Object.keys(entries).filter((id) =>
    /^(shell-app|profiles-page|settings-page)--/.test(id)
  );
  assert.ok(shells.length >= 35);
  for (const id of shells) {
    for (const width of [320, 1280]) {
      const page = await browser.newPage({
        viewport: { width, height: 800 },
        reducedMotion: 'reduce',
      });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(story(id));
      await page.locator('app-root h1').first().waitFor({ timeout: 15000 });
      await page.waitForLoadState('networkidle');
      const played = entries[id].tags.includes('play-fn');
      if (played)
        await page.waitForSelector('[data-play-completed="true"]', {
          state: 'attached',
          timeout: 10000,
        });
      const check = async (state) => {
        const name = `${id}-${width}-${state}`;
        await settled(page);
        if (process.env.SCREENSHOTS)
          await page.screenshot({ path: `${process.env.SCREENSHOTS}/${name}.png` });
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          name + ' scrolls sideways'
        );
        const problems = await problemsIn(page, 'app-root');
        assert.deepEqual(problems, [], name + ':\n' + problems.join('\n'));
      };
      await check('page');
      for (const menu of played
        ? []
        : ['workspace-switcher', 'user-menu', 'app-menu', 'settings-menu']) {
        const button = page.getByTestId(menu);
        if (!(await button.isVisible())) continue;
        await button.click();
        await check(menu);
        await page.keyboard.press('Escape');
      }
      assert.deepEqual(errors, [], id + ': ' + errors.join('\n'));
      await page.close();
    }
    console.log(id + ' passed');
  }

  // Every kit control in each product's colours, on the dark and the light theme.
  const themes = Object.keys(entries).filter((id) => id.startsWith('theme-kit--'));
  assert.ok(themes.length >= 8);
  for (const id of themes) {
    const page = await browser.newPage({
      viewport: { width: 1000, height: 1400 },
      reducedMotion: 'reduce',
    });
    await page.goto(story(id));
    await page.getByRole('heading', { name: 'Members' }).waitFor({ timeout: 15000 });
    await page.waitForLoadState('networkidle');
    if (process.env.SCREENSHOTS)
      await page.screenshot({ path: process.env.SCREENSHOTS + '/' + id + '.png', fullPage: true });
    const problems = await problemsIn(page, 'main', ['color-contrast']);
    assert.deepEqual(problems, [], id + ':\n' + problems.join('\n'));
    await page.close();
    console.log(id + ' passed');
  }

  // Parts of a page on a phone, on both themes, after each story used them.
  const parts = Object.keys(entries).filter((id) =>
    /^(assistant|channels|charts|comments|languages|markdown|notifications|parts)-/.test(id)
  );
  assert.ok(parts.length >= 25);
  for (const id of parts) {
    for (const theme of ['dark', 'light']) {
      const page = await browser.newPage({
        viewport: { width: 320, height: 760 },
        reducedMotion: 'reduce',
      });
      await page.goto(story(id));
      if (entries[id].tags.includes('play-fn'))
        await page.waitForSelector('[data-play-completed="true"]', { state: 'attached' });
      await page.waitForLoadState('networkidle');
      await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
      await settled(page);
      if (process.env.SCREENSHOTS)
        await page.screenshot({ path: `${process.env.SCREENSHOTS}/${id}-${theme}.png` });
      const problems = await problemsIn(page, '#storybook-root');
      assert.deepEqual(problems, [], `${id} ${theme}:\n` + problems.join('\n'));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), id);
      await page.close();
    }
    console.log(id + ' passed');
  }
} finally {
  await browser?.close();
  server.close();
}
