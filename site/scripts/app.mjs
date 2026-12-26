// The app inside the landing page: the window's own code, on sample data.
//
//   node site/scripts/app.mjs
//
// Written to site/app. What the sample never opens is left out of it.

import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { build } from 'vite';

import { root } from '../../scripts/tools.mjs';

const OUT = join(root, 'site/app');
const EMPTY = '\0empty';
const UNUSED = [/^mermaid$/, /^@xterm\//, /^@shikijs\/langs\/(?!tsx|css|bash)/, /gallery\/Gallery$/];

/** Runs before the app does. A focus or a scroll in here would otherwise move the
 *  page around it, and this page is not one to find in a search. */
const KEPT_INSIDE = `
  try { if (localStorage.getItem('graphe:theme') === null) localStorage.setItem('graphe:theme', 'light'); } catch (e) {}
  const focus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (how) { focus.call(this, { ...how, preventScroll: true }); };
  Element.prototype.scrollIntoView = function (how) {
    const block = typeof how === 'object' ? how.block ?? 'start' : how === false ? 'end' : 'start';
    for (let box = this.parentElement; box; box = box.parentElement) {
      if (box.scrollHeight <= box.clientHeight || !/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
      const [a, b] = [this.getBoundingClientRect(), box.getBoundingClientRect()];
      const [over, under] = [a.top - b.top, a.bottom - b.bottom];
      box.scrollTop += block === 'start' ? over : block === 'end' ? under : block === 'center' ? (over + under) / 2 : over < 0 ? over : Math.max(0, under);
    }
  };
`;

await rm(OUT, { recursive: true, force: true });
await build({
  root,
  logLevel: 'warn',
  base: './',
  build: { outDir: OUT, emptyOutDir: true, reportCompressedSize: false },
  plugins: [
    {
      name: 'leave-out',
      enforce: 'pre',
      resolveId: (id) => (UNUSED.some((one) => one.test(id)) ? EMPTY : null),
      transformIndexHtml: (html) => ({
        html: html.replace(/\/\*[^]*?\*\//g, ''),
        tags: [
          { tag: 'meta', attrs: { name: 'robots', content: 'noindex' }, injectTo: 'head-prepend' },
          { tag: 'script', children: KEPT_INSIDE, injectTo: 'head-prepend' },
        ],
      }),
      load: (id) => (id === EMPTY ? 'export default []; export const Terminal = class {}; export const FitAddon = class {};' : null),
    },
  ],
});

const files = await readdir(OUT, { recursive: true, withFileTypes: true });
let bytes = 0;
for (const file of files) if (file.isFile()) bytes += (await stat(join(file.parentPath, file.name))).size;
console.log(`site/app: ${files.length} files, ${(bytes / 1e6).toFixed(1)} MB`);
