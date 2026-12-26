// Every picture on the landing page, captured from the app's own interface.
//
//   node site/scripts/shots.mjs            all of them
//   node site/scripts/shots.mjs review     the ones whose name starts with that
//
// At 2x, written as WebP where the page loads them. The share cards are the top
// of the page itself.

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { chromium } from 'playwright';
import { createServer } from 'vite';

import { root } from '../../scripts/tools.mjs';

const OUT = join(root, 'site/assets/web');
const only = process.argv[2] ?? '';

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const foot = (page, name) => page.locator('.shelf__foot button', { hasText: name }).click();

/** Name, and how to get there. `clip` is what to keep, in the window's own
 *  pixels; without one it is the whole window. */
const SHOTS = [
  {
    name: 'conversation',
    go: async (page) => {
      await page.locator('.shelf__row', { hasText: 'pricing page' }).first().click();
    },
  },
  {
    name: 'models',
    themes: ['light'],
    // Tall enough to hold the models and the agents at once.
    style: '.thinking__menu, .thinking__list { max-height: none !important; }',
    go: async (page) => {
      await page.locator('.shelf__row', { hasText: 'pricing page' }).first().click();
      await page.locator('.thinking__chip').first().click();
    },
    clip: async (page) => {
      const menu = await page.locator('.thinking__menu').boundingBox();
      return { x: menu.x, y: menu.y, width: menu.width, height: menu.height };
    },
  },
  {
    name: 'line',
    themes: ['light'],
    // Wider than anybody keeps it, so the names can be read at this size.
    style: ':root { --shelf-width: 380px !important; }',
    go: async (page) => {
      await page.locator('.shelf__row', { hasText: 'pricing page' }).first().click();
    },
    clip: () => ({ x: 0, y: 0, width: 379, height: 480 }),
  },
  {
    name: 'review',
    themes: ['dark'],
    go: (page) => foot(page, 'Review'),
  },
  {
    name: 'canvas',
    themes: ['light'],
    go: async (page) => {
      await foot(page, 'Canvas');
      await pause(400);
      await page.getByText('Two ways').last().click();
    },
  },
];

await mkdir(OUT, { recursive: true });
const server = await createServer({ root, logLevel: 'error', server: { port: 0 } });
await server.listen();
const home = `${server.resolvedUrls.local[0]}?open=paper-street`;
const browser = await chromium.launch();

/** Chromium encodes WebP itself, so nothing has to be installed for it. */
const encoder = await browser.newPage();
async function webp(png, width) {
  const said = await encoder.evaluate(
    async ({ bytes, wide }) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${bytes}`)).blob());
      const scale = Math.min(1, wide / image.width);
      const canvas = new OffscreenCanvas(Math.round(image.width * scale), Math.round(image.height * scale));
      const draw = canvas.getContext('2d');
      draw.imageSmoothingQuality = 'high';
      draw.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 });
      const all = new Uint8Array(await blob.arrayBuffer());
      let text = '';
      for (let at = 0; at < all.length; at += 32768) text += String.fromCharCode(...all.subarray(at, at + 32768));
      return btoa(text);
    },
    { bytes: png.toString('base64'), wide: width },
  );
  return Buffer.from(said, 'base64');
}

for (const theme of ['light', 'dark']) {
  for (const { name, themes = ['light', 'dark'], go, clip, style } of SHOTS) {
    if (!name.startsWith(only) || !themes.includes(theme)) continue;
    const page = await browser.newPage({
      viewport: { width: 1360, height: 850 },
      deviceScaleFactor: 2,
      colorScheme: theme,
      reducedMotion: 'reduce',
    });
    await page.goto(home);
    await page.locator('.composer__input').first().waitFor();
    if (style !== undefined) await page.addStyleTag({ content: style });
    await pause(600);
    await go(page);
    await page.mouse.move(1, 1);
    await page.evaluate(() => document.fonts.ready);
    await pause(1200);
    const png = await page.screenshot(clip === undefined ? {} : { clip: await clip(page) });
    await writeFile(join(OUT, `${name}-${theme}.webp`), await webp(png, 2720));
    if (clip === undefined) await writeFile(join(OUT, `${name}-${theme}-1360.webp`), await webp(png, 1360));
    await page.close();
    console.log(`${name}-${theme}`);
  }
}

/** What a shared link unfurls to, and what GitHub shows for the repository: the
 *  top of the page itself. */
if (only === '' || 'cards'.startsWith(only)) {
  for (const [name, width, height] of [['og', 1200, 630], ['social-preview', 1280, 640]]) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
    await page.goto(`${server.resolvedUrls.local[0]}site/index.html`);
    await page.addStyleTag({
      content: `.nav nav, .nav .button, .actions, .hero .fine { display: none !important; }
        .hero { padding-top: 132px; } .hero h1 { font-size: 112px; } .hero__field { top: 60px; } .hero .lead { font-size: 25px; margin-top: 22px; }
        .hero .window { margin-top: 34px; } .hero__words { width: 640px; }`,
    });
    await page.evaluate(() => document.fonts.ready);
    await pause(900);
    await page.screenshot({ path: join(OUT, `${name}.png`) });
    await page.close();
    console.log(name);
  }
}

await browser.close();
await server.close();
