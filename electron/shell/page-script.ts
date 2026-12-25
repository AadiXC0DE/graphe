/** What runs inside the page beside the conversation. */

/**
 * A world of our own inside the page.
 *
 * The script below runs in an isolated world rather than the page's own, so it
 * cannot be read, replaced or leaned on by anything the site loads, and the
 * site keeps every prototype it started with. Nothing is added to the page's
 * own world, the preload still hands out nothing, and the store stays the
 * pane's own — this reads and drives the page from outside it. Electron keeps
 * 0 and 999 for itself.
 */
export const PAGE_WORLD = 1207;

/**
 * How the page is read and driven, as the page itself sees it.
 *
 * Written for a model rather than a person: things come back named the way a
 * screen reader would say them — a role, the words on them, a handle — because
 * that is what survives the markup being rewritten underneath, and because a
 * model can aim at "Get started" and cannot aim at a pixel.
 *
 * Raw on purpose. A template literal would eat every backslash in here, and
 * every regular expression with it.
 */
export const PAGE_SCRIPT = String.raw`
if (!window.__graphePage) { window.__graphePage = (function () {
  var HANDLES = [];
  var MOST_NAME = 120;
  var MOST_LINES = 600;
  var DEEPEST = 30;
  var SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, HEAD: 1, META: 1, LINK: 1, TITLE: 1 };
  var ROLE = {
    A: 'link', BUTTON: 'button', SELECT: 'combobox', TEXTAREA: 'textbox', IMG: 'image',
    H1: 'heading', H2: 'heading', H3: 'heading', H4: 'heading', H5: 'heading', H6: 'heading',
    NAV: 'navigation', HEADER: 'banner', FOOTER: 'contentinfo', MAIN: 'main',
    ASIDE: 'complementary', FORM: 'form', UL: 'list', OL: 'list', LI: 'listitem',
    TABLE: 'table', SUMMARY: 'summary', LABEL: 'label'
  };
  var HOLDS = { navigation: 1, banner: 1, contentinfo: 1, main: 1, complementary: 1, form: 1, list: 1, listitem: 1, table: 1 };
  var TAKES_A_PRESS = {
    link: 1, button: 1, textbox: 1, checkbox: 1, radio: 1, combobox: 1,
    tab: 1, menuitem: 1, switch: 1, option: 1, summary: 1
  };

  function attr(el, name) { try { return el.getAttribute(name) || ''; } catch (e) { return ''; } }
  function tidy(text) { return String(text || '').replace(/\s+/g, ' ').trim(); }
  function pad(depth) { return new Array(depth + 1).join('  '); }

  function roleOf(el) {
    var given = attr(el, 'role').trim().toLowerCase();
    if (given) return given;
    var tag = el.tagName;
    if (tag === 'INPUT') {
      var kind = (attr(el, 'type') || 'text').toLowerCase();
      if (kind === 'checkbox') return 'checkbox';
      if (kind === 'radio') return 'radio';
      if (kind === 'submit' || kind === 'button' || kind === 'reset' || kind === 'image') return 'button';
      if (kind === 'hidden') return '';
      return 'textbox';
    }
    if (tag === 'A' && !attr(el, 'href')) return '';
    return ROLE[tag] || '';
  }

  function actionable(el) {
    if (el.disabled === true) return false;
    if (TAKES_A_PRESS[roleOf(el)]) return true;
    if (el.isContentEditable) return true;
    if (el.hasAttribute && el.hasAttribute('onclick')) return true;
    var stop = attr(el, 'tabindex');
    return stop !== '' && stop !== '-1';
  }

  function visible(el) {
    if (attr(el, 'aria-hidden') === 'true') return false;
    if (el.hidden === true) return false;
    var style = null;
    try { style = window.getComputedStyle(el); } catch (e) { style = null; }
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    var box = null;
    try { box = el.getBoundingClientRect(); } catch (e) { box = null; }
    if (box && box.width === 0 && box.height === 0) return false;
    return true;
  }

  function labelOf(el) {
    try {
      if (el.labels && el.labels.length) return tidy(el.labels[0].innerText || el.labels[0].textContent);
    } catch (e) {}
    var around = el.closest ? el.closest('label') : null;
    return around ? tidy(around.innerText || around.textContent) : '';
  }

  /** Structural things are named only by what somebody wrote on them. Letting a
      landmark take its name from everything inside it names the whole page. */
  function nameOf(el, structural) {
    var aria = tidy(attr(el, 'aria-label'));
    if (aria) return aria.slice(0, MOST_NAME);
    var by = attr(el, 'aria-labelledby');
    if (by) {
      var words = [];
      var ids = by.split(/\s+/);
      for (var i = 0; i < ids.length; i++) {
        var other = document.getElementById(ids[i]);
        if (other) words.push(tidy(other.innerText || other.textContent));
      }
      var joined = tidy(words.join(' '));
      if (joined) return joined.slice(0, MOST_NAME);
    }
    var tag = el.tagName;
    if (tag === 'IMG') return tidy(attr(el, 'alt')).slice(0, MOST_NAME);
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      var written = labelOf(el) || tidy(attr(el, 'placeholder')) || tidy(attr(el, 'title')) || tidy(attr(el, 'name'));
      return written.slice(0, MOST_NAME);
    }
    if (structural) return '';
    return tidy(el.innerText || el.textContent).slice(0, MOST_NAME);
  }

  function valueOf(el) {
    var tag = el.tagName;
    if (tag === 'INPUT') {
      var kind = (attr(el, 'type') || 'text').toLowerCase();
      if (kind === 'checkbox' || kind === 'radio') return el.checked ? 'ticked' : 'not ticked';
      if (kind === 'password') return el.value ? 'something in it' : 'empty';
      return tidy(el.value);
    }
    if (tag === 'TEXTAREA' || tag === 'SELECT') return tidy(el.value);
    return '';
  }

  function handle(el) { HANDLES.push(el); return 'e' + HANDLES.length; }
  function quoted(text) { return text ? ' ' + JSON.stringify(text) : ''; }

  function describe(el) {
    var name = nameOf(el, false);
    return (roleOf(el) || 'thing') + (name ? ' ' + JSON.stringify(name) : ' with nothing written on it');
  }

  function line(el, depth, role, name) {
    var value = valueOf(el);
    return pad(depth) + '- ' + role + quoted(name) + (value ? ' [' + value + ']' : '') + ' [ref=' + handle(el) + ']';
  }

  function walk(el, depth, lines) {
    if (depth > DEEPEST) return;
    var kids = el.children;
    for (var i = 0; i < kids.length && lines.length < MOST_LINES; i++) {
      var kid = kids[i];
      if (SKIP[kid.tagName] || !visible(kid)) continue;
      var role = roleOf(kid);
      if (actionable(kid)) {
        var named = nameOf(kid, false);
        lines.push(line(kid, depth, role || 'button', named));
        if (!named) walk(kid, depth + 1, lines);
        continue;
      }
      if (role === 'heading' || role === 'image') {
        lines.push(line(kid, depth, role, nameOf(kid, false)));
        continue;
      }
      if (HOLDS[role]) {
        lines.push(line(kid, depth, role, nameOf(kid, true)));
        walk(kid, depth + 1, lines);
        continue;
      }
      if (kid.children.length === 0) {
        var words = tidy(kid.innerText || kid.textContent);
        if (words) lines.push(pad(depth) + '- text ' + JSON.stringify(words.slice(0, MOST_NAME)));
        continue;
      }
      walk(kid, depth, lines);
    }
  }

  function read() {
    HANDLES = [];
    var lines = [];
    walk(document.body || document.documentElement, 0, lines);
    if (!lines.length) lines.push('(nothing on the page is showing)');
    if (lines.length >= MOST_LINES) lines.push('(the page carries on past this; scroll to it and read again)');
    return lines.join('\n');
  }

  function worthNaming() {
    var out = [];
    var all = document.querySelectorAll('a, button, input, select, textarea, summary, label, [role], [onclick], [tabindex], h1, h2, h3, h4, h5, h6, img, [aria-label]');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (SKIP[el.tagName] || !visible(el)) continue;
      out.push({ el: el, name: nameOf(el, false), act: actionable(el) });
    }
    return out;
  }

  /** One match is the answer. Several, and the one that takes a press wins,
      because a box and the label above it read exactly the same. */
  function pick(list, matches) {
    var found = [];
    for (var i = 0; i < list.length; i++) if (matches(list[i])) found.push(list[i]);
    if (!found.length) return null;
    if (found.length === 1) return { one: found[0].el };
    var doers = [];
    for (var j = 0; j < found.length; j++) if (found[j].act) doers.push(found[j]);
    if (doers.length === 1) return { one: doers[0].el };
    return { many: (doers.length ? doers : found).slice(0, 8) };
  }

  function find(target) {
    var want = String(target || '').trim();
    if (!want) return { none: true };
    if (/^e[0-9]+$/i.test(want)) {
      var held = HANDLES[parseInt(want.slice(1), 10) - 1];
      if (held && held.isConnected) return { one: held };
      return { stale: true };
    }
    var low = want.toLowerCase();
    var list = worthNaming();
    var hit = pick(list, function (one) { return one.name.toLowerCase() === low; });
    if (!hit) hit = pick(list, function (one) { return one.name.toLowerCase().indexOf(low) !== -1; });
    if (hit) return hit;
    var wider = [];
    var all = document.body ? document.body.querySelectorAll('*') : [];
    for (var i = 0; i < all.length && i < 4000 && wider.length < 40; i++) {
      var el = all[i];
      if (SKIP[el.tagName] || el.children.length || !visible(el)) continue;
      var words = tidy(el.innerText || el.textContent);
      if (words && words.toLowerCase().indexOf(low) !== -1) wider.push({ el: el, name: words, act: false });
    }
    return pick(wider, function () { return true; }) || { none: true };
  }

  function tooMany(target, many) {
    var said = [];
    for (var i = 0; i < many.length; i++) {
      said.push(describe(many[i].el) + ' [ref=' + handle(many[i].el) + ']');
    }
    return 'Several things on the page read like ' + JSON.stringify(target) + ': ' + said.join('; ') +
      '. Nothing was touched. Aim at one of those handles instead.';
  }

  function fire(el, name) {
    try { el.dispatchEvent(new Event(name, { bubbles: true })); } catch (e) {}
  }

  function press(el) {
    try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) {}
    try { if (el.focus) el.focus(); } catch (e) {}
    try { el.click(); } catch (e) {
      return { ok: false, because: 'The page would not take a press on ' + describe(el) + '.' };
    }
    return { ok: true, did: 'Pressed ' + describe(el) + '.' };
  }

  function write(el, text, submit) {
    var tag = el.tagName;
    var editable = el.isContentEditable;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA' && !editable) {
      return { ok: false, because: describe(el) + ' is not something words can be typed into. Read the page and name the box itself.' };
    }
    try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) {}
    try { el.focus(); } catch (e) {}
    if (editable) el.textContent = text; else el.value = text;
    fire(el, 'input');
    fire(el, 'change');
    var did = 'Typed ' + JSON.stringify(text) + ' into ' + describe(el) + '.';
    if (!submit) return { ok: true, did: did + ' Nothing was sent.' };
    var wanted = true;
    try {
      wanted = el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
      el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));
    } catch (e) {}
    var form = el.form || (el.closest ? el.closest('form') : null);
    if (wanted && form) {
      try { form.requestSubmit ? form.requestSubmit() : form.submit(); } catch (e) {}
      return { ok: true, did: did + ' Sent the form.' };
    }
    return { ok: true, did: did + ' Pressed enter on it.' };
  }

  function moveTo(el) {
    try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) {}
    return { ok: true, did: 'Scrolled to ' + describe(el) + '.' };
  }

  function moveBy(way) {
    var tall = document.body ? document.body.scrollHeight : 0;
    var step = Math.round(window.innerHeight * 0.85);
    if (way === 'top') window.scrollTo(0, 0);
    else if (way === 'bottom') window.scrollTo(0, tall);
    else window.scrollBy(0, way === 'up' ? -step : step);
    var down = Math.round(window.scrollY);
    var most = Math.max(0, tall - window.innerHeight);
    return { ok: true, did: 'Scrolled ' + way + '. The page is ' + down + ' down out of ' + most + '.' };
  }

  function act(what) {
    if (what.kind === 'move' && !what.target) return moveBy(what.way);
    var found = find(what.target);
    if (found.stale) return { ok: false, because: 'That handle is gone from the page. Read the page again and aim at what is on it now.' };
    if (found.none) return { ok: false, because: 'Nothing on the page reads like ' + JSON.stringify(what.target) + '. Nothing was touched. Read the page and use words that are really on it.' };
    if (found.many) return { ok: false, because: tooMany(what.target, found.many) };
    if (what.kind === 'press') return press(found.one);
    if (what.kind === 'write') return write(found.one, what.text, what.submit === true);
    return moveTo(found.one);
  }

  return { read: read, act: act };
})(); }
`;
