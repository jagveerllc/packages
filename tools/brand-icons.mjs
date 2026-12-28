#!/usr/bin/env node
// Makes the icons in shared/brands/<brand> from its logo.svg, for what doesn't take an SVG icon. Run it after changing a logo,
// look at the pictures, and copy them with tools/repos.py sync.
//
// favicon.ico (16, 32 and 48 px): Bing, feed readers and link unfurlers ask for it by convention.
// apple-touch-icon.png (180 px): the app on the home screen of an iPhone. Without it, iOS shows a screenshot of the page.
// icon-{48,96,192,512}.png for search, social metadata and the app. The 192, 512 and icon-maskable.png
// (512 px) versions are also in the app manifest from MapConfig(), for
// the home screen of Android. Android cuts the last one into the shape of the phone's other icons.
// mcp-icon.jpg (96 px), for a product's app: its MCP server sends it to assistants with every answer (AddServerInfo in the .NET
// packages), so it is a JPEG of about 3 KB.
//
//   CHROME=/path/to/chrome node tools/brand-icons.mjs <brand>...
//
// The touch icon and the maskable one are opaque, because phones fill transparency themselves. The others keep the logo's.
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

// A logo that is a tile of its own fills the touch icon, with the tile's colour behind its round corners.
const TILES = { arxtic: '#0e1629', biostox: '#0a1628', chaox: '#120824' };
// The others are inset by this part of the size on each side, on the design package's canvas or on a colour of their own.
const INSETS = { ayrport: 0.13, caxadia: 0.16, jagveer: 0.14, xygnal: 0.14 };
const GROUNDS = { ayrport: '#000000' };

const brands = process.argv.slice(2);
if (!brands.length || !brands.every((brand) => brand in TILES || brand in INSETS)) {
  console.error('usage: node tools/brand-icons.mjs <brand>...');
  process.exit(2);
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  channel: process.env.CHROME ? undefined : 'chrome',
});
const page = await browser.newPage({ deviceScaleFactor: 1 });

/** An SVG as a size x size PNG or other `picture`: transparent, or on `background` with `pad` pixels around it. */
async function render(svg, size, { background = 'transparent', pad = 0, ...picture } = {}) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<!doctype html><body style="margin:0;width:${size}px;height:${size}px;background:${background}">` +
      `<img src="${svg}" alt="" style="display:block;box-sizing:border-box;width:${size}px;height:${size}px;padding:${pad}px;object-fit:contain">`
  );
  await page.waitForFunction(
    () => document.images[0].complete && document.images[0].naturalWidth > 0
  );
  return page.screenshot({ type: 'png', omitBackground: background === 'transparent', ...picture });
}

/**
 * The logo for a phone that cuts its icons: the tile up to the edges, and what is on it inside the circle that every shape
 * leaves, which is 80% of the width, with a little room around it.
 */
async function maskable(logo, size, background, tiled) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<!doctype html><body style="margin:0;background:${background}">` +
      logo.replace('<svg ', `<svg style="display:block;width:${size}px;height:${size}px" `)
  );
  await page.evaluate((tiled) => {
    const svg = document.querySelector('svg');
    const { width, height } = svg.viewBox.baseVal;
    if (tiled) svg.querySelector('rect').removeAttribute('rx');
    const drawing = document.createElementNS(svg.namespaceURI, 'g');
    const after = [...svg.children].slice(
      tiled ? [...svg.children].indexOf(svg.querySelector('rect')) + 1 : 0
    );
    svg.append(drawing);
    drawing.append(...after);
    // The farthest point that is drawn, line widths included.
    let reach = 0;
    for (const shape of drawing.querySelectorAll('path,line,circle,ellipse,rect')) {
      if (shape.closest('mask')) continue;
      const matrix = svg.getScreenCTM().inverse().multiply(shape.getScreenCTM());
      const line = parseFloat(getComputedStyle(shape).strokeWidth) / 2;
      const edge = getComputedStyle(shape).stroke === 'none' ? 0 : line;
      for (let i = 0, length = shape.getTotalLength(); i <= 400; i++) {
        const { x, y } = shape.getPointAtLength((length * i) / 400).matrixTransform(matrix);
        reach = Math.max(reach, Math.hypot(x - width / 2, y - height / 2) + edge);
      }
    }
    const scale = Math.min(1, (0.36 * width) / reach);
    drawing.setAttribute(
      'transform',
      `translate(${width / 2} ${height / 2}) scale(${scale}) translate(${-width / 2} ${-height / 2})`
    );
  }, tiled);
  return page.screenshot({ type: 'png' });
}

/** An ICO file holding PNG images (every browser and Windows since Vista reads those). */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2); // type: icon
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, i) => {
    const entry = 6 + 16 * i;
    head.writeUInt8(size % 256, entry); // width and height; 0 means 256
    head.writeUInt8(size % 256, entry + 1);
    head.writeUInt16LE(1, entry + 4); // colour planes
    head.writeUInt16LE(32, entry + 6); // bits per pixel
    head.writeUInt32LE(png.length, entry + 8);
    head.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map(({ png }) => png)]);
}

for (const brand of brands) {
  const folder = new URL(`../shared/brands/${brand}/`, import.meta.url);
  const logo = readFileSync(new URL('logo.svg', folder), 'utf8');
  const svg = `data:image/svg+xml;base64,${Buffer.from(logo).toString('base64')}`;
  const background = TILES[brand] ?? GROUNDS[brand] ?? '#080b11';
  const images = [];
  for (const size of [16, 32, 48]) images.push({ size, png: await render(svg, size) });
  writeFileSync(new URL('favicon.ico', folder), ico(images));
  const opaque = (size, picture) =>
    render(svg, size, { background, pad: Math.round(size * (INSETS[brand] ?? 0)), ...picture });
  writeFileSync(new URL('apple-touch-icon.png', folder), await opaque(180));
  for (const size of [48, 96, 192, 512])
    writeFileSync(new URL(`icon-${size}.png`, folder), await render(svg, size));
  // The company has no app of its own.
  if (brand === 'jagveer') continue;
  writeFileSync(
    new URL('icon-maskable.png', folder),
    await maskable(logo, 512, background, brand in TILES)
  );
  writeFileSync(new URL('mcp-icon.jpg', folder), await opaque(96, { type: 'jpeg', quality: 90 }));
}
await browser.close();
