// Every picture on the landing page, captured from the app's own interface.
//
//   node site/scripts/shots.mjs            all of them
//   node site/scripts/shots.mjs review     the ones whose name starts with that
//
// Both themes, at 2x, written as WebP where the page loads them. The share cards
// are drawn from the page's own words and one of the captures.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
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
    // Tall enough to hold the models and the agents at once.
    style: '.thinking__menu, .thinking__list { max-height: none !important; }',
    go: async (page) => {
      await page.locator('.shelf__row', { hasText: 'pricing page' }).first().click();
      await page.locator('.thinking__chip').first().click();
    },
    clip: async (page) => {
      const menu = await page.locator('.thinking__menu').boundingBox();
      return { x: menu.x - 32, y: menu.y - 32, width: menu.width + 64, height: menu.height + 96 };
    },
  },
  {
    name: 'line',
    // Wider than anybody keeps it, so the names can be read at this size.
    style: ':root { --shelf-width: 380px !important; }',
    go: async (page) => {
      await page.locator('.shelf__row', { hasText: 'pricing page' }).first().click();
    },
    clip: () => ({ x: 0, y: 0, width: 379, height: 480 }),
  },
  {
    name: 'review',
    go: (page) => foot(page, 'Review'),
  },
  {
    name: 'ask',
    go: async (page) => {
      await page.locator('.away__asked').first().evaluate((node) => node.scrollIntoView({ block: 'center' }));
    },
    clip: async (page) => {
      const box = await page.locator('.away__asked').first().boundingBox();
      return { x: box.x - 10, y: box.y - 10, width: box.width + 20, height: box.height + 20 };
    },
  },
  {
    name: 'canvas',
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
  for (const { name, go, clip, style } of SHOTS) {
    if (!name.startsWith(only)) continue;
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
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
    await writeFile(join(OUT, `${name}-${theme}.webp`), await webp(png, 2880));
    if (clip === undefined) await writeFile(join(OUT, `${name}-${theme}-1440.webp`), await webp(png, 1440));
    await page.close();
    console.log(`${name}-${theme}`);
  }
}

/** What a shared link unfurls to, and what GitHub shows for the repository. */
if (only === '' || 'cards'.startsWith(only)) {
  const data = async (path, type) => `data:${type};base64,${(await readFile(path)).toString('base64')}`;
  const font = await data(join(root, 'site/assets/fonts/Satoshi-Variable.woff2'), 'font/woff2');
  const shot = await data(join(OUT, 'conversation-light.webp'), 'image/webp');
  const icon = await data(join(root, 'build/icons/128x128.png'), 'image/png');
  for (const [name, width, height] of [['og', 1200, 630], ['social-preview', 1280, 640]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.setContent(`<style>
      @font-face { font-family: Satoshi; src: url(${font}); font-weight: 300 900; }
      body { margin: 0; overflow: hidden; background: #fafafa; color: #1c1c1c; font: 500 26px/1.4 Satoshi; }
      .line { position: absolute; left: 87px; top: 150px; bottom: 0; width: 2px; background: #d4d4d4; }
      .node { position: absolute; left: 78px; top: 262px; width: 20px; height: 20px; border-radius: 50%; background: #b34528; box-shadow: 0 0 0 8px #fafafa; }
      img.icon { position: absolute; left: 60px; top: 60px; width: 56px; }
      .name { position: absolute; left: 134px; top: 68px; font-size: 30px; }
      h1 { position: absolute; left: 134px; top: 226px; margin: 0; width: 470px; font-size: 78px; font-weight: 500; line-height: 1; letter-spacing: -0.045em; }
      p { position: absolute; left: 134px; bottom: 48px; margin: 0; color: #565656; }
      img.shot { position: absolute; left: 640px; top: 96px; width: 1040px; border: 1px solid #d4d4d4; border-radius: 12px; box-shadow: 0 30px 70px -30px rgb(0 0 0 / 0.35); }
    </style><div class="line"></div><div class="node"></div><img class="icon" src="${icon}"><div class="name">Graphe</div>
    <h1>Every coding agent, one window.</h1><p>macOS, Windows and Linux</p><img class="shot" src="${shot}">`);
    await page.evaluate(() => document.fonts.ready);
    await pause(300);
    await page.screenshot({ path: join(OUT, `${name}.png`) });
    await page.close();
    console.log(name);
  }
}

await browser.close();
await server.close();
