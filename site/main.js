/* The page reads whole without any of this: the bands, the live window, the
   download links for this computer, and the small things that answer a press. */

import { COLOURS, drawBands } from './bands.js';

const all = (selector, from = document) => [...from.querySelectorAll(selector)];
const one = (selector) => document.querySelector(selector);
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ------------------------------------------------------------- the download */

const facts = JSON.parse(one('script[type="application/ld+json"]').textContent)['@graph'];
const VERSION = facts.find((fact) => fact['@type'] === 'SoftwareApplication').softwareVersion;
const RELEASE = `https://api.github.com/repos/AadiXC0DE/graphe/releases/tags/v${VERSION}`;

for (const slot of all('[data-version]')) slot.textContent = VERSION;

const said = `${navigator.userAgentData?.platform ?? ''} ${navigator.userAgent}`;
const phone = /android|iphone|ipad/i.test(said) || navigator.userAgentData?.mobile === true;
const here = phone ? null : /mac/i.test(said) ? 'mac' : /win/i.test(said) ? 'windows' : /linux/i.test(said) ? 'linux' : null;

if (here !== null) {
  const card = one(`[data-os="${here}"]`);
  card.classList.add('is-here');
  one('[data-download-says]').textContent = `Download for ${card.querySelector('h3').textContent}`;
}

// Straight to a file once the release has it. Until then, and if GitHub will not
// say, every link goes to the release page.
fetch(RELEASE)
  .then((answer) => (answer.ok ? answer.json() : { assets: [] }))
  .then(({ assets }) => {
    const files = new Map(assets.map((file) => [file.name, file.browser_download_url]));
    for (const link of all('[data-file]')) {
      link.href = files.get(link.dataset.file.replace('{v}', VERSION)) ?? link.href;
    }
    // A Mac does not say which chip it has, so that press goes to the choice.
    if (here === null || here === 'mac') return;
    one('[data-download]').href = one(`[data-os="${here}"] a`).href;
  })
  .catch(() => undefined);

for (const button of all('[data-copy]')) {
  button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(button.previousElementSibling.textContent);
    button.textContent = 'Copied';
    button.classList.add('is-copied');
    setTimeout(() => {
      button.textContent = 'Copy';
      button.classList.remove('is-copied');
    }, 1600);
  });
}

/* ------------------------------------------------------------- the pictures */

drawBands();

const arriving = new IntersectionObserver(
  (seen) => {
    let step = 0;
    for (const { isIntersecting, target } of seen) {
      if (!isIntersecting) continue;
      target.style.setProperty('--step', String(step));
      step += 1;
      target.classList.add('is-in');
      arriving.unobserve(target);
    }
  },
  { rootMargin: '0px 0px -12% 0px' },
);
for (const node of all('[data-rise], .lane')) arriving.observe(node);

const nav = one('.nav');
new IntersectionObserver(([hero]) => nav.classList.toggle('is-away', !hero.isIntersecting), { rootMargin: '-80px 0px 0px' }).observe(one('.hero__words'));

/** The Review window stands up as it comes into view. */
const tilt = one('[data-tilt]');
if (!still) {
  const lean = () => {
    const box = tilt.getBoundingClientRect();
    if (box.top > innerHeight || box.bottom < 0) return;
    tilt.style.setProperty('--lean', String(Math.min(1, Math.max(0, (box.top - innerHeight * 0.28) / (innerHeight * 0.72)))));
  };
  lean();
  addEventListener('scroll', lean, { passive: true });
}

/* --------------------------------------------------------- who answers next */

const swap = one('[data-swap]');
const then = one('[data-swap-then]');
const picks = all('[data-agent]', swap);

function answerWith(pick) {
  const [paint, ink] = COLOURS[pick.dataset.agent];
  for (const button of picks) button.setAttribute('aria-pressed', String(button === pick));
  // The one leaving stays underneath while the next is drawn over it.
  const leaving = then.cloneNode(true);
  leaving.removeAttribute('data-swap-then');
  leaving.classList.add('is-leaving');
  then.before(leaving);
  setTimeout(() => leaving.remove(), 800);
  then.style.background = paint;
  then.style.color = ink;
  then.firstElementChild.textContent = pick.textContent;
  if (still) return;
  then.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: 700, easing: 'cubic-bezier(0.77, 0, 0.175, 1)' });
  then.firstElementChild.animate([{ transform: 'translateX(-60px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 620, delay: 120, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'backwards' });
}

let turning = null;
for (const pick of picks) {
  pick.addEventListener('click', () => {
    clearInterval(turning);
    turning = false;
    answerWith(pick);
  });
}
if (!still) {
  new IntersectionObserver(
    ([seen]) => {
      if (turning === false) return;
      clearInterval(turning);
      turning = seen.isIntersecting
        ? setInterval(() => {
            if (document.hidden) return;
            const at = picks.findIndex((pick) => pick.getAttribute('aria-pressed') === 'true');
            answerWith(picks[(at + 1) % picks.length]);
          }, 2600)
        : null;
    },
    { threshold: 0.6 },
  ).observe(swap);
}

/* ---------------------------------------------------------------- the guard */

for (const button of all('[data-allow]')) {
  button.addEventListener('click', () => {
    const lane = button.closest('.lane');
    const on = lane.classList.toggle('is-allowed');
    button.setAttribute('aria-pressed', String(on));
    button.textContent = on ? 'Undo' : 'Allow';
  });
}

/* ---------------------------------------------------------- the live window */

/** The app itself, on sample data, laid over its own picture. Too small to use
 *  on a phone, and not worth the megabyte on a slow line. */
const SIZE = 1360;
const holder = one('[data-window]');
const glass = one('[data-glass]');
const wake = one('[data-wake]');
const tabs = one('[data-tabs]');
const slow = navigator.connection?.saveData === true || /2g|3g/.test(navigator.connection?.effectiveType ?? '');

const waitFor = async (get, tries = 100) => {
  for (let at = 0; at < tries; at += 1) {
    const found = get();
    if (found) return found;
    await new Promise((done) => setTimeout(done, 80));
  }
  throw new Error('not there');
};

async function openWindow() {
  const frame = document.createElement('iframe');
  frame.title = 'Graphe, running on a sample project';
  // Until it is pressed, the page scrolls past it and tabs over it.
  frame.inert = true;
  frame.src = 'app/index.html?open=paper-street';
  glass.append(frame);
  const fit = () => frame.style.setProperty('--scale', String(glass.clientWidth / SIZE));
  fit();
  new ResizeObserver(fit).observe(glass);

  const inside = () => frame.contentDocument;
  const row = () => all('.shelf__row', inside() ?? document.createElement('div')).find((node) => node.textContent.includes('pricing page'));
  const show = async (name) => {
    const target = name === 'conversation' ? row() : all('.shelf__foot button', inside()).find((node) => node.textContent.trim().startsWith(name));
    target?.click();
    for (const tab of all('button', tabs)) tab.setAttribute('aria-pressed', String(tab.dataset.show === name));
  };

  (await waitFor(row)).click();
  await waitFor(() => inside().querySelector('.composer__input'));
  await new Promise((done) => setTimeout(done, 700));
  glass.classList.add('is-live');

  const start = () => {
    frame.inert = false;
    wake.hidden = true;
  };
  wake.hidden = false;
  wake.addEventListener('click', () => {
    start();
    frame.focus();
  });
  // Scrolled past, it goes back to letting the page scroll.
  new IntersectionObserver(([seen]) => {
    if (seen.isIntersecting) return;
    frame.inert = true;
    wake.hidden = false;
  }).observe(glass);

  tabs.hidden = false;
  one('[data-live-note]').textContent = 'This is the app itself, running on a sample project.';
  for (const button of all('[data-show]')) {
    button.hidden = false;
    button.addEventListener('click', () => {
      if ('jump' in button.dataset) holder.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' });
      void show(button.dataset.show);
      start();
    });
  }
}

if (innerWidth >= 900 && !phone && !slow) {
  const begin = () => (window.requestIdleCallback ?? ((run) => setTimeout(run, 600)))(() => openWindow().catch(() => undefined));
  if (document.readyState === 'complete') begin();
  else addEventListener('load', begin, { once: true });
}
