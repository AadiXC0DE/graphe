// Draws the application icon in every format a system asks for.
//
//   node scripts/make-icon.mjs
//
// The results are committed, so packaging never needs a browser. The .icns and
// .ico containers are written here rather than by `iconutil`, so the icon can be
// redrawn on any system.

import { chromium } from 'playwright';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { root } from './tools.mjs';

const buildDir = join(root, 'build');
const siteDir = join(root, 'site');

const GROUND = '#16141f';
const POINT = '#ffffff';
const [VERMILION, LILAC, MARIGOLD] = ['#ff5026', '#b9b2ff', '#ffb31f'];

/** Bands from the edge, wound into a G around one point, on a square of 100.
 *  Below 40 pixels three of them blur into one, so one is what is drawn. */
const WIDE = { x: 49, y: 51, thick: 9.5, point: 6, bands: [[34.5, VERMILION], [25, LILAC], [15.5, MARIGOLD]] };
const SMALL = { x: 48, y: 53, thick: 17, point: 9, bands: [[27, VERMILION]] };

/** `inset` is the margin a system expects around the shape. */
function mark(inset, size) {
  const side = 1024 - inset * 2;
  const { x, y, thick, point, bands } = size < 40 ? SMALL : WIDE;
  const drawn = bands.map(
    ([r, colour]) =>
      `<path d="M101 ${y - r}H${x}A${r} ${r} 0 1 0 ${x + r} ${y}" fill="none" stroke="${colour}" stroke-width="${thick + 0.2}"/>`,
  );
  return `
<svg width="100%" height="100%" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
  <clipPath id="edge"><rect width="100" height="100" rx="22.5"/></clipPath>
  <g transform="translate(${inset} ${inset}) scale(${side / 100})" clip-path="url(#edge)">
    <rect width="100" height="100" fill="${GROUND}"/>
    ${drawn.join('')}
    <circle cx="${x}" cy="${y}" r="${point}" fill="${POINT}"/>
  </g>
</svg>`;
}

const browser = await chromium.launch();

async function png(size, inset) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<body style="margin:0;height:100vh;overflow:hidden">${mark(inset, size)}</body>`);
  const bytes = await page.screenshot({ omitBackground: true });
  await page.close();
  return bytes;
}

/** macOS wants air around the shape; Windows and Linux draw it edge to edge. */
const MAC = 102;
const FULL = 24;

/** An .icns is a magic word, a length, and tagged PNGs. */
async function icns() {
  const kinds = [
    ['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512],
    ['ic10', 1024], ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512],
  ];
  const parts = [];
  for (const [kind, size] of kinds) {
    const image = await png(size, MAC);
    const head = Buffer.alloc(8);
    head.write(kind, 0, 'ascii');
    head.writeUInt32BE(image.length + 8, 4);
    parts.push(head, image);
  }
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'ascii');
  head.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([head, body]);
}

/** An .ico is a directory of sizes followed by the PNGs it points at. */
async function ico(sizes) {
  const images = [];
  for (const size of sizes) images.push(await png(size, size <= 32 ? 0 : FULL));
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach((image, index) => {
    const at = 6 + 16 * index;
    head.writeUInt8(sizes[index] % 256, at);
    head.writeUInt8(sizes[index] % 256, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(image.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += image.length;
  });
  return Buffer.concat([head, ...images]);
}

await rm(join(buildDir, 'icons'), { recursive: true, force: true });
await mkdir(join(buildDir, 'icons'), { recursive: true });

await writeFile(join(buildDir, 'icon.png'), await png(1024, MAC));
await writeFile(join(buildDir, 'icon.icns'), await icns());
await writeFile(join(buildDir, 'icon.ico'), await ico([16, 20, 24, 32, 40, 48, 64, 128, 256]));
for (const size of [16, 32, 48, 64, 128, 256, 512]) {
  await writeFile(join(buildDir, 'icons', `${size}x${size}.png`), await png(size, size <= 32 ? 0 : FULL));
}

await writeFile(join(siteDir, 'favicon-96x96.png'), await png(96, FULL));
await writeFile(join(siteDir, 'favicon-192x192.png'), await png(192, FULL));
await writeFile(join(siteDir, 'apple-touch-icon.png'), await png(180, 0));
await copyFile(join(buildDir, 'icon.ico'), join(siteDir, 'favicon.ico'));

await browser.close();
console.log('wrote build/icon.{png,icns,ico}, build/icons/ and the site favicons');
