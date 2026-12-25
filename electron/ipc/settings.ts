/** What somebody has chosen about the app itself, and what it has spent. */

import { app, dialog, shell } from 'electron';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { defaultAgentDir } from '../../src/agent/pi/adapter';
import { forgetLogins } from '../../src/agent/pi/computer';
import { fleet } from '../../src/cost/fleet';
import { createLimit } from '../../src/cost/limits';
import { readAppearance } from '../../src/design/appearance';
import { writeAtomically } from '../../src/lib/atomic';
import {
  CHANNEL,
  type ComputerStatus,
  type Preferences,
  type SpendLimit,
  type SpendSummary,
  whereIn,
} from '../../src/lib/ipc';
import { themeFrom } from '../../src/lib/theme';
import type { TokenUsageView } from '../../src/lib/token-days';
import { asComputerUse } from '../../src/work/computeruse';
import { plainTrouble } from '../plainly';
import { sessionsFolder } from '../shell/checkouts';
import { showWhatIsWaiting } from '../shell/notify';
import { factsFrom, onePreference, preferences, syncComputerUse } from '../shell/preferences';
import { projectAt } from '../shell/projects';
import { mainWindow, repaintFrame } from '../shell/window';
import { detailsOf, done, fail, NOTHING_OPEN } from '../shell/words';
import { readTokenUsage } from '../tokens';
import type { Handle } from './handle';

export function registerSettings(handle: Handle): void {
  handle<Preferences>(CHANNEL.preferences, async () => done((await preferences()).all()));

  handle<Preferences>(CHANNEL.setShowMe, async (_event, args) => {
    const [on] = args;
    if (typeof on !== 'boolean') return done((await preferences()).all());
    return done(await (await preferences()).change({ showMe: on }));
  });

  handle<Preferences>(CHANNEL.setOpensIn, async (_event, args) => {
    const [which, name] = args;
    if (which !== 'editor' && which !== 'terminal') {
      const prefs = await preferences();
      return done(prefs.all());
    }
    const prefs = await preferences();
    return done(await prefs.change({ [which]: typeof name === 'string' ? name : null }));
  });

  /* One road for the plain rows on Behaviour and Notifications. Each is
     narrowed to the shape it is, so a window that asks for nonsense gets the
     preferences back unchanged rather than writing it. */
  handle<Preferences>(CHANNEL.setPreference, async (_event, args) => {
    const [which, value] = args;
    const prefs = await preferences();
    const some = onePreference(which, value);
    if (some === null) return done(prefs.all());
    const saved = await prefs.change(some);
    showWhatIsWaiting();
    if (which === 'customAgents') mainWindow?.webContents.send(CHANNEL.connectionChanged);
    return done(saved);
  });

  handle<Preferences>(CHANNEL.setKeepLogins, async (_event, args) => {
    const [on] = args;
    if (typeof on !== 'boolean') return fail(NOTHING_OPEN);
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    const kept = (await preferences()).all().keptLogins;
    // Turning it off throws away what was kept, rather than leaving somebody's
    // signed-in accounts on this disk under a switch that says they are not.
    if (!on) await forgetLogins(await defaultAgentDir(), open.path);
    return done(await (await preferences()).change({ keptLogins: { ...kept, [open.path]: on } }));
  });

  handle<Preferences>(CHANNEL.setComputerUse, async (_event, args) => {
    const [raw] = args;
    // Read back defensively: a renderer putting nonsense here must not become
    // a switch that turns itself on.
    const use = asComputerUse(raw);
    const changed = await (await preferences()).change({ computerUse: use });
    syncComputerUse(factsFrom(use));
    return done(changed);
  });

  handle<ComputerStatus>(CHANNEL.computerStatus, async () => {
    const places =
      process.platform === 'win32'
        ? ['ProgramFiles', 'ProgramFiles(x86)'].flatMap((name) => {
            const root = process.env[name];
            return root === undefined ? [] : [join(root, 'Microsoft Office', 'root', 'Office16', 'EXCEL.EXE')];
          })
        : ['/Applications/Microsoft Excel.app'];
    const found = await Promise.all(places.map((one) => stat(one).then(() => true, () => false)));
    return done({ excelInstalled: found.includes(true) });
  });

  handle<null>(CHANNEL.openComputerSettings, async (_event, args) => {
    const [which] = args;
    const page =
      which === 'point'
        ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
        : 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';
    // The settings pages, by the names the computer knows them under — the
    // same pages the desktop tools open when a permission is missing.
    await shell.openExternal(page).catch(() => undefined);
    return done(null);
  });

  handle<Preferences>(CHANNEL.setTheme, async (_event, args) => {
    const [theme] = args;
    const base = themeFrom(theme);
    const prefs = await preferences();
    // The base belongs to the appearance; the theme is its mirror.
    const appearance = { ...prefs.all().appearance, base };
    repaintFrame(appearance);
    return done(await prefs.change({ theme: base, appearance }));
  });

  /* Off keeps an add-on's tools and drops its hooks; it takes effect on the
     next conversation, because what an extension registered is decided while
     the session is being built. */
  handle<Preferences>(CHANNEL.setAddons, async (_event, args) => {
    const [choice] = args;
    const prefs = await preferences();
    if (choice !== 'on' && choice !== 'tools-only' && choice !== 'off') return done(prefs.all());
    return done(await prefs.change({ addons: choice }));
  });

  /* How it looks. Read forgivingly — anything unreadable falls back to the
     shipped answer for that one field, so a hand-edited file costs the field
     it broke rather than the whole appearance. */
  handle<Preferences>(CHANNEL.setAppearance, async (_event, args) => {
    const [raw] = args;
    const prefs = await preferences();
    const appearance = readAppearance(raw);
    repaintFrame(appearance);
    return done(await prefs.change({ appearance, theme: appearance.base }));
  });

  /* Somebody's own stylesheet, loaded last so it wins. The precise control
     behind the Appearance row: every value the builder sets is a token, and
     this is where a token the builder does not offer gets written. */
  handle<{ css: string; file: string }>(CHANNEL.ownStyles, async () => {
    const file = join(app.getPath('userData'), 'graphe.css');
    const css = await readFile(file, 'utf8').catch(() => '');
    return done({ css, file });
  });

  /* Read when it is asked for, not when a sitting happens to settle. The window
     only ever heard the split as an aside to a `spend-summary`, so "See where
     it went" was dead for the whole of the first sitting and after any reload. */
  handle<SpendSummary | null>(CHANNEL.spendSplit, (_event, args) => {
    const open = projectAt(whereIn(args));
    return Promise.resolve(done(open?.held.spend.ledger?.summary() ?? null));
  });

  /* Tokens by day, read when the cost screen opens rather than kept warm —
     the transcripts are on this disk already and nobody needs them twice a
     minute. Not per project: the question the grid answers is "how much work
     went through my account", which is bigger than one folder. */
  handle<TokenUsageView | null>(CHANNEL.tokenUsage, async () =>
    done(await readTokenUsage(sessionsFolder())),
  );

  /* The same days as a CSV, saved where the person says. Written by the shell
     because the window has no disk of its own. */
  handle<string | null>(CHANNEL.exportSpend, async (_event, args) => {
    const [csv] = args;
    if (typeof csv !== 'string' || csv === '') return fail(NOTHING_OPEN);
    const where = await dialog.showSaveDialog(mainWindow ?? undefined!, {
      defaultPath: join(app.getPath('downloads'), 'graphe-spend.csv'),
      filters: [{ name: 'Comma separated values', extensions: ['csv'] }],
    });
    if (where.canceled || where.filePath === undefined) return done(null);
    try {
      await writeAtomically(where.filePath, csv);
      shell.showItemInFolder(where.filePath);
      return done(where.filePath);
    } catch (cause) {
      const raw = cause instanceof Error ? cause.message : String(cause);
      return fail(plainTrouble(raw, detailsOf(cause)));
    }
  });

  handle<SpendLimit | null>(CHANNEL.spendLimit, () => Promise.resolve(done(fleet.ceiling)));

  /* The technical audience reaches in through GRAPHE_SPEND_LIMIT; this is the
     same ceiling, set from the meter where the hand already is. */
  handle<SpendLimit | null>(CHANNEL.setSpendLimit, async (_event, args) => {
    const [ceiling] = args;
    if (ceiling === null) {
      fleet.hold(null);
      await (await preferences()).change({ ceiling: null });
      return done(null);
    }
    const money = ceiling as { minor?: unknown; currency?: unknown };
    if (
      typeof money.minor !== 'number' ||
      !Number.isFinite(money.minor) ||
      money.minor <= 0 ||
      typeof money.currency !== 'string' ||
      money.currency === ''
    ) {
      return done(fleet.ceiling);
    }
    const held = createLimit({ minor: Math.round(money.minor), currency: money.currency }, 'session');
    fleet.hold(held);
    await (await preferences()).change({ ceiling: held.ceiling });
    return done(fleet.ceiling);
  });
}
