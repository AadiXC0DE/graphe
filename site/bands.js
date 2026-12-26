/* The coloured bands. Each scene is measured from the page it sits in and drawn
   in real pixels, so a band is the same shape at every width. */

const NS = 'http://www.w3.org/2000/svg';
const still = matchMedia('(prefers-reduced-motion: reduce)');

/** The band, the words on it, and what runs along it when that is not white. */
export const COLOURS = {
  claude: ['#ff5026', '#16141f'],
  codex: ['#16141f', '#ffffff', '#ffb31f'],
  gemini: ['#2f49f5', '#ffffff', '#ffa9c6'],
  opencode: ['#ffb31f', '#16141f'],
  cursor: ['#ffa9c6', '#16141f'],
  copilot: ['#0a5c46', '#ffffff', '#b9b2ff'],
  key: ['#b9b2ff', '#16141f'],
};

const AGENTS = [
  ['Claude Code', 'claude'],
  ['Codex', 'codex'],
  ['Gemini CLI', 'gemini'],
  ['Any model, your key', 'key'],
  ['Cursor', 'cursor'],
  ['OpenCode', 'opencode'],
  ['GitHub Copilot', 'copilot'],
];

const clamp = (least, value, most) => Math.min(most, Math.max(least, value));
const n = (value) => Math.round(value * 100) / 100;

function make(tag, attributes, parent) {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  parent?.append(node);
  return node;
}

/** A path through square corners, each one rounded to `radius`. */
function through(points, radius) {
  let d = `M${n(points[0][0])} ${n(points[0][1])}`;
  for (let at = 1; at < points.length - 1; at += 1) {
    const [before, corner, after] = [points[at - 1], points[at], points[at + 1]];
    const toward = (from) => {
      const [dx, dy] = [from[0] - corner[0], from[1] - corner[1]];
      const long = Math.hypot(dx, dy);
      const by = Math.min(radius, long);
      return [corner[0] + (dx / long) * by, corner[1] + (dy / long) * by];
    };
    const [a, b] = [toward(before), toward(after)];
    const turn = (corner[0] - before[0]) * (after[1] - corner[1]) - (corner[1] - before[1]) * (after[0] - corner[0]);
    d += `L${n(a[0])} ${n(a[1])}A${n(radius)} ${n(radius)} 0 0 ${turn > 0 ? 1 : 0} ${n(b[0])} ${n(b[1])}`;
  }
  const last = points[points.length - 1];
  return `${d}L${n(last[0])} ${n(last[1])}`;
}

function band(svg, d, colour, width, at = 0, name = 'band') {
  return make('path', { d, class: name, stroke: colour, 'stroke-width': n(width), pathLength: 1, style: `--at:${at}` }, svg);
}

function word(svg, text, x, y, size, colour, at = 0) {
  const node = make('text', { x: n(x), y: n(y), fill: colour, 'font-size': n(size), 'dominant-baseline': 'central', class: 'band__word', style: `--at:${at}` }, svg);
  node.textContent = text;
  return node;
}

/** A sheet over the whole of `host`, drawn again whenever its size changes. */
function sheet(host, draw) {
  const svg = make('svg', { class: 'bands', 'aria-hidden': 'true' });
  host.prepend(svg);
  let was = '';
  const again = () => {
    const { width, height } = host.getBoundingClientRect();
    const now = `${Math.round(width)}x${Math.round(height)}`;
    if (now === was) return;
    was = now;
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.replaceChildren();
    draw(svg, width, height);
  };
  again();
  new ResizeObserver(again).observe(host);
  return svg;
}

const within = (host, node) => {
  const [a, b] = [host.getBoundingClientRect(), node.getBoundingClientRect()];
  return { left: b.left - a.left, top: b.top - a.top, width: b.width, height: b.height, right: b.right - a.left, bottom: b.bottom - a.top };
};

/* ---------------------------------------------------------------- the hero */

/** Seven agents from the edge of the page, round one corner, into one window. */
function hero(host) {
  const field = host.querySelector('[data-field]');
  const into = host.querySelector('[data-window]');
  const svg = sheet(host, (on, wide) => {
    const place = within(host, field);
    const small = wide < 900;
    const thick = small ? clamp(22, wide * 0.058, 44) : clamp(26, wide * 0.0325, 62);
    const all = thick * AGENTS.length;
    const inner = thick * (small ? 0.7 : 1.1);
    const left = place.left;
    const bottom = within(host, into).top + 40;
    const down = make('g', {}, on);
    const names = make('g', {}, on);
    AGENTS.forEach(([name, colour], at) => {
      const mid = thick * (at + 0.5);
      const y = place.top + mid;
      const x = left + mid;
      const d = through([[wide + 4, y], [x, y], [x, bottom]], inner + all - mid);
      const [paint, ink, running = '#ffffff'] = COLOURS[colour];
      const path = band(down, d, paint, thick + 0.6, at);
      const run = band(down, d, running, thick * 0.2, at, 'band__run');
      path.addEventListener('pointerenter', () => {
        run.classList.remove('is-now');
        void run.getBoundingClientRect();
        run.classList.add('is-now');
      });
      word(names, name, left + all + inner + thick * 0.25, y + 1, thick * 0.47, ink, at);
    });
  });
  requestAnimationFrame(() => requestAnimationFrame(() => svg.classList.add('is-drawn')));
}

/* --------------------------------------------------------------- the forks */

const TRIES = [
  ['feat/hero-type', 'claude'],
  ['feat/hero-photo', 'gemini'],
  ['feat/hero-video', 'opencode'],
];

/** main, three branches off it, and the one that is kept going back in. */
function forks(host) {
  const buttons = [...host.querySelectorAll('[data-keep]')];
  let kept = buttons.findIndex((one) => one.getAttribute('aria-pressed') === 'true');
  let progress = still.matches ? 1 : 0;
  let parts = [];

  const show = () => {
    // Each stretch of the drawing has its own share of the scroll.
    for (const { node, from, to } of parts) {
      const part = clamp(0, (progress - from) / (to - from), 1);
      if (node.tagName === 'path') node.style.strokeDashoffset = String(1 - part);
      else node.classList.toggle('is-in', part > 0.5);
    }
    host.classList.toggle('is-done', progress > 0.74);
  };

  sheet(host, (on, wide, high) => {
    parts = [];
    const small = wide < 760;
    const gap = high * 0.045;
    const thick = (high - gap * 3) / 4;
    const row = (at) => thick * (at + 0.5) + gap * at;
    const start = small ? 8 : wide * 0.07;
    const radius = thick * 0.5 + gap;
    const ends = wide * (small ? 0.76 : 0.72);
    const home = wide * (small ? 0.89 : 0.86);
    const size = thick * 0.36;
    const share = (node, from, to) => {
      node.classList.add('is-scrubbed');
      parts.push({ node, from, to });
    };

    TRIES.forEach(([name, colour], at) => {
      const x = start + (thick + gap) * at + thick / 2;
      const [paint, ink] = COLOURS[colour];
      share(band(on, through([[x, row(3)], [x, row(at)], [ends, row(at)]], radius + thick * 0.5), paint, thick), 0.1 + at * 0.06, 0.62 + at * 0.06);
      const back = band(on, through([[ends - 1, row(at)], [home, row(at)], [home, row(3)]], radius + thick * 0.5), paint, thick, 0, 'band band--back');
      back.classList.toggle('is-kept', at === kept);
      back.dataset.back = String(at);
      share(word(on, small ? name.replace('feat/hero-', '') : name, x + thick * 0.95, row(at), size, ink), 0.4 + at * 0.05, 0.5 + at * 0.05);
      buttons[at].style.left = `${ends}px`;
      buttons[at].style.top = `${row(at)}px`;
      buttons[at].style.color = ink;
    });
    share(band(on, `M-4 ${row(3)}H${wide + 4}`, '#16141f', thick), 0, 0.72);
    share(word(on, 'main', start + thick * 0.1, row(3), size, '#ffffff'), 0.12, 0.2);
    const node = make('circle', { cx: n(home), cy: n(row(3)), r: n(thick * 0.2), class: 'forks__node' }, on);
    node.style.transformOrigin = `${n(home)}px ${n(row(3))}px`;
    show();
  });

  for (const button of buttons) {
    button.addEventListener('click', () => {
      kept = Number(button.dataset.keep);
      for (const one of buttons) one.setAttribute('aria-pressed', String(one === button));
      for (const back of host.querySelectorAll('[data-back]')) back.classList.toggle('is-kept', Number(back.dataset.back) === kept);
      const node = host.querySelector('.forks__node');
      node.classList.remove('is-hit');
      void node.getBoundingClientRect();
      node.classList.add('is-hit');
    });
  }

  if (still.matches) return;
  const follow = () => {
    const box = host.getBoundingClientRect();
    const next = clamp(0, (innerHeight * 0.92 - box.top) / (innerHeight * 0.42 + box.height * 0.5), 1);
    // Drawn once and left: scrolling back up does not take it apart again.
    if (next <= progress) return;
    progress = next;
    show();
  };
  follow();
  addEventListener('scroll', follow, { passive: true });
}

/* ----------------------------------------------------------------- the end */

/** The same seven, wound into the mark. */
function end(host) {
  const svg = sheet(host, (on, wide, high) => {
    const small = wide < 900;
    const outer = small ? wide * 0.42 : clamp(220, Math.min(wide * 0.235, high * 0.46), 420);
    const thick = outer / (AGENTS.length + 2.6);
    const cx = small ? wide - outer * 0.86 : wide - outer - wide * 0.05;
    const cy = small ? outer + 40 : high * 0.5;
    AGENTS.forEach(([, colour], at) => {
      const r = outer - thick * (at + 0.5);
      band(on, `M${n(wide + 4)} ${n(cy - r)}H${n(cx)}A${n(r)} ${n(r)} 0 1 0 ${n(cx + r)} ${n(cy)}`, colour === 'claude' ? '#ffffff' : COLOURS[colour][0], thick + 0.6, at);
    });
    const dot = make('circle', { cx: n(cx), cy: n(cy), r: n(thick * 1.25), class: 'end__node' }, on);
    dot.style.transformOrigin = `${n(cx)}px ${n(cy)}px`;
  });
  new IntersectionObserver(([one], self) => {
    if (!one.isIntersecting) return;
    svg.classList.add('is-drawn');
    self.disconnect();
  }, { threshold: 0.25 }).observe(host);
}

/* ------------------------------------------------------- the small pictures */

const [LILAC, PINK, MARIGOLD, WHITE] = ['#b9b2ff', '#ffa9c6', '#ffb31f', '#ffffff'];

/** Each is a few bands, in the order they are drawn: colour, path, width. */
const PICTURES = {
  app: { lines: [[LILAC, 'M14 200V54a40 40 0 0 1 40-40H306a40 40 0 0 1 40 40V200'], [MARIGOLD, 'M92 120H250', 72]], dot: [250, 156, 17] },
  browser: { lines: [[PINK, 'M360 178H122A78 78 0 1 1 200 100'], [LILAC, 'M360 150H122A50 50 0 1 1 172 100']], dot: [122, 100, 20] },
  apps: { lines: [[LILAC, 'M34 62H118V146H34V48'], [MARIGOLD, 'M118 104H242'], [PINK, 'M242 62H326V146H242V48']], dot: [180, 104, 24] },
  terminal: { lines: [[MARIGOLD, 'M36 32L104 100L36 168'], [WHITE, 'M136 158H270']], blinks: 1 },
  memory: { lines: [[PINK, 'M0 172H180A72 72 0 1 0 108 100A72 72 0 0 0 180 172H360'], [LILAC, 'M180 144A44 44 0 1 1 224 100']], dot: [180, 100, 15] },
  cost: { lines: [[MARIGOLD, 'M0 100H262', 56], [WHITE, 'M282 24V176', 16]] },
  advisor: { lines: [[LILAC, 'M44 64L118 138L238 18'], [PINK, 'M44 104L118 178L278 18']] },
  skills: { lines: [[LILAC, 'M0 44H196'], [PINK, 'M0 100H196'], [MARIGOLD, 'M0 156H196'], [WHITE, 'M196 100H252', 140], [WHITE, 'M252 100H360']] },
  look: { lines: [[LILAC, 'M154 186H54a40 40 0 0 1-40-40V54a40 40 0 0 1 40-40H146a40 40 0 0 1 40 40V200'], [MARIGOLD, 'M228 0V200'], [PINK, 'M256 0V200'], [WHITE, 'M284 0V200'], [LILAC, 'M312 0V200']], dot: [100, 100, 20] },
};

function picture(host) {
  const { lines, dot, blinks } = PICTURES[host.dataset.picture];
  const svg = make('svg', { viewBox: '0 0 360 200', class: 'picture', 'aria-hidden': 'true' });
  host.prepend(svg);
  lines.forEach(([colour, d, width = 28], at) => band(svg, d, colour, width, at).classList.toggle('is-blinking', at === blinks));
  if (dot !== undefined) make('circle', { cx: dot[0], cy: dot[1], r: dot[2] }, svg);
  host.addEventListener('pointerenter', ({ pointerType }) => {
    if (pointerType !== 'mouse') return;
    host.style.setProperty('--step', '0');
    host.classList.add('is-again');
    void svg.getBoundingClientRect();
    host.classList.remove('is-again');
  });
}

const SCENES = { hero, forks, end };
export function drawBands() {
  for (const host of document.querySelectorAll('[data-scene]')) SCENES[host.dataset.scene](host);
  for (const host of document.querySelectorAll('[data-picture]')) picture(host);
}
