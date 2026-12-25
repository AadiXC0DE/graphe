/** Terminals in the panel. */

import { CHANNEL, type TerminalKind, type TerminalSession, whereIn } from '../../src/lib/ipc';
import { canonical } from '../services/workspace-registry';
import { folderFor } from '../shell/checkouts';
import { projectAt } from '../shell/projects';
import { terminals } from '../shell/terminals';
import { done, fail, NO_TERMINAL, NOTHING_OPEN } from '../shell/words';
import type { Handle } from './handle';

export function registerTerminals(handle: Handle): void {
  /**
   * A terminal in the workspace this call names.
   *
   * The folder comes from the same resolver every other call uses, so it is the
   * workspace somebody selected and never a path off the wire. Nothing about
   * the call can choose a command: what starts is the person's own shell.
   */
  handle<TerminalSession>(CHANNEL.terminalOpen, async (_event, args) => {
    const [size] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const asked = (size ?? {}) as { cols?: unknown; rows?: unknown; kind?: unknown };
    const kind: TerminalKind =
      asked.kind === 'agent' || asked.kind === 'server' ? asked.kind : 'shell';
    const made = terminals.open({
      workspace: folderFor(open, where),
      kind,
      cols: typeof asked.cols === 'number' ? asked.cols : 80,
      rows: typeof asked.rows === 'number' ? asked.rows : 24,
    });
    if (!made.ok) {
      const state = terminals.available();
      return fail({
        what: 'I could not start a terminal here.',
        because: state.yes === false ? state.because : made.because,
        actionLabel: 'Got it',
      });
    }
    return done(made.session);
  });

  handle<{ data: string; sequence: number }>(CHANNEL.terminalScrollback, (_event, args) => {
    const [id] = args;
    return Promise.resolve(done(typeof id === 'string' ? terminals.snapshot(id) : { data: '', sequence: 0 }));
  });

  handle<null>(CHANNEL.terminalWrite, (_event, args) => {
    const [id, data] = args;
    if (typeof id !== 'string' || typeof data !== 'string') return Promise.resolve(fail(NO_TERMINAL));
    if (data.length > 64 * 1024) return Promise.resolve(fail(NO_TERMINAL));
    return Promise.resolve(terminals.write(id, data) ? done(null) : fail(NO_TERMINAL));
  });

  handle<null>(CHANNEL.terminalResize, (_event, args) => {
    const [id, cols, rows] = args;
    if (typeof id !== 'string' || typeof cols !== 'number' || typeof rows !== 'number') {
      return Promise.resolve(fail(NO_TERMINAL));
    }
    return Promise.resolve(terminals.resize(id, cols, rows) ? done(null) : fail(NO_TERMINAL));
  });

  handle<null>(CHANNEL.terminalClose, (_event, args) => {
    const [id] = args;
    if (typeof id !== 'string') return Promise.resolve(fail(NO_TERMINAL));
    terminals.close(id);
    return Promise.resolve(done(null));
  });

  handle<readonly TerminalSession[]>(CHANNEL.terminalList, (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return Promise.resolve(done<readonly TerminalSession[]>([]));
    const folder = canonical(folderFor(open, where));
    return Promise.resolve(
      done(terminals.list().filter((one) => canonical(one.workspace) === folder)),
    );
  });
}
