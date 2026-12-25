/** What people are told when something does not work, and the two shapes every
 *  answer takes. */

import type { Result, Trouble } from '../../src/lib/ipc';
import { ShowError, showSays } from '../../src/preview/show';
import type { Workspace } from '../../src/projects/workspaces';
import { reviewWords } from '../../src/work/reviewqueue';
import { knownTrouble } from '../plainly';
import type { Held } from './projects';

/** The raw text, whole chain of it.
 *
 *  The interesting failure is almost never the one at the top: the adapter wraps
 *  what went wrong in a sentence a person can read, and the sentence a developer
 *  needs is underneath it. Unwrapping `cause` here is the difference between
 *  "Show technical details" being useful and being decoration. */
export function detailsOf(cause: unknown, depth = 0): string | undefined {
  if (typeof cause === 'string' && cause !== '') return cause;
  if (!(cause instanceof Error)) return undefined;

  const own = cause.stack ?? `${cause.name}: ${cause.message}`;
  if (depth >= 4) return own;
  const beneath = detailsOf(cause.cause, depth + 1);
  return beneath === undefined ? own : `${own}\n\nCaused by:\n${beneath}`;
}

export function fail<T>(trouble: Trouble): Result<T> {
  return { ok: false, trouble };
}

export function done<T>(value: T): Result<T> {
  return { ok: true, value };
}

/** By far the most likely failure in this file, and the one most often shown as
 *  a stack trace by everything else on the market. The marker is what turns
 *  this from a card into the connect screen: a first-time user's job is not to
 *  read about the missing account, it is to connect one. */
export function noAccountConnected(cause: unknown): Trouble {
  return {
    what: 'I am not ready to work yet.',
    because:
      'It looks like no account has been connected on this computer, so there is nothing for me to think with. Connect one and open the folder again.',
    actionLabel: 'Got it',
    details: detailsOf(cause),
    marker: 'connect',
  };
}

export function noSafetyNet(cause: unknown): Trouble {
  return {
    what: 'I could not set up a way to undo things in that folder.',
    because:
      'I save a restore point before every risky change, and I could not start doing that here. I will not work in a folder I cannot put back.',
    actionLabel: 'Got it',
    details: detailsOf(cause),
  };
}

export const NOT_A_FOLDER: Trouble = {
  what: 'I could not open that.',
  because: 'It is not a folder I can find on this computer any more.',
  actionLabel: 'Got it',
};

/** The one the picker hits: a project that was here last time and is not here
 *  now. It is worth its own sentence, because "I could not open that" reads as
 *  our failure and this one is a fact about their computer — and because the
 *  useful thing to offer is taking it off the list, not trying again. */
export function movedOrGone(name: string): Trouble {
  return {
    what: `I cannot find ${name} any more.`,
    because:
      'The folder has been moved, renamed or thrown away since you last opened it. Nothing of yours has been touched, I just do not know where to look.',
    actionLabel: 'Take it off the list',
  };
}

/** A model the window has already switched to on screen, that the conversation
 *  would not take. Named rather than swallowed: the alternative is a chip that
 *  says one thing while the answers come from another. */
export function couldNotUseModel(named: string, many: number): Trouble {
  return {
    what:
      many === 1
        ? 'One conversation is still answering as the model it had.'
        : `${String(many)} conversations are still answering as the model they had.`,
    because: `${named} could not be brought into ${many === 1 ? 'it' : 'them'}, usually because the account for it is not connected. It is saved as your choice, so a new conversation will use it.`,
    actionLabel: 'Got it',
  };
}

/** A switch handed something that is neither on nor off. Nothing has gone wrong
 *  with the folder, so it must not read as though it has. */
export const NOT_A_YES_OR_NO: Trouble = {
  what: 'That switch was not given a yes or a no.',
  because: 'Try it again. Nothing was changed.',
  actionLabel: 'Got it',
};

export const NOTHING_OPEN: Trouble = {
  what: 'I do not have a folder to work in yet.',
  because: 'Pick the folder your project lives in and I will start there.',
  actionLabel: 'Got it',
};

/** The one answer this folder gives while it is a parent holding several
 *  projects rather than a project itself. Said the same way everywhere, so the
 *  second card is never a surprise: open the child project and do it there. */
export const SEVERAL_PROJECTS: Trouble = {
  what: 'This folder holds several projects.',
  because:
    'This works on one project at a time. Open the one you mean, a folder inside this one, and try again there.',
  actionLabel: 'Got it',
};

/**
 * The files moved under every conversation in this project.
 *
 * Not through a tool call — the interceptor already catches those. This is for
 * the three ways the project changes with nobody's tool involved: work taken
 * off the board, a person's own editor, and going back to an earlier moment.
 * A check that passed did so against files that are no longer there.
 */
export function filesMovedIn(open: Workspace<Held>): void {
  for (const one of open.held.sessions.open) one.held.forgetChecks();
}

export const NOT_GOING_ANY_MORE: Trouble = {
  what: 'That one is not going any more.',
  because: 'It finished, or it was stopped, so there is nothing left to hear you.',
  actionLabel: 'Got it',
};

/** It is between turns, not mid-turn. A sentence handed over now would be put
 *  on a queue that only a run already going ever reads, and lost when the run
 *  is packed away — so it is refused out loud instead. */
export const DID_NOT_HEAR: Trouble = {
  what: 'It did not hear that.',
  because: 'It had just finished the step it was on, so there was nothing left mid-turn to take the sentence. Your words are still where you typed them.',
  actionLabel: 'Got it',
};

export function couldNotSay(cause: unknown): Trouble {
  return {
    what: 'I could not get that through to it.',
    because: cause instanceof Error ? cause.message : 'It did not take the message.',
    actionLabel: 'Got it',
  };
}

export const COULD_NOT_TIDY: Trouble = {
  what: 'I could not tidy this conversation just now.',
  because: 'There is not enough settled conversation to shorten yet, or it is already being tidied.',
  actionLabel: 'Got it',
};

/** The line stays where it is, and says so. */
export function couldNotTakeBack(because: string): Trouble {
  return {
    what: 'I could not take the line back.',
    because: 'It is still waiting behind what is running, so nothing has been lost. Try again in a moment.',
    actionLabel: 'Got it',
    ...(because.trim() === '' ? {} : { details: because }),
  };
}

export const PICKER_FAILED: Trouble = {
  what: 'I could not open the folder picker.',
  because: 'Something on this computer would not let the window open.',
  actionLabel: 'Got it',
};

export const NOTHING_TO_SHOW: Trouble = {
  what: 'There is nothing to look at yet.',
  because: 'Open the folder your project lives in and I will get it ready for you.',
  actionLabel: 'Got it',
};

/** A call about the page that names a project the page does not belong to. The
 *  page is one view for the whole window, so acting on it would reach somebody
 *  else's page. */
export const NOT_THIS_PAGE: Trouble = {
  what: 'That page is not the one on screen.',
  because: 'The page beside the conversation belongs to another project, so I left it alone.',
  actionLabel: 'Got it',
};

export const NO_SUCH_VERSION: Trouble = {
  what: 'I could not find that version of your project.',
  because: 'It is not one of the versions I have saved for this folder.',
  actionLabel: 'Got it',
};

/**
 * Something the timeline could not do, in its own words.
 *
 * `HistoryError` messages are already written for a person — that module exists
 * so git is never spoken aloud — so the sentence comes straight through and only
 * the raw output is tucked away. Anything else is a failure we did not plan for,
 * and it gets the generic card rather than whatever text happened to be on it.
 */
export function historyTrouble(cause: unknown): Trouble {
  const details = detailsOf(cause);
  if (cause instanceof Error && cause.name === 'HistoryError') {
    const raw = (cause as Error & { details?: string }).details ?? details ?? '';
    return {
      what: cause.message,
      because: 'Nothing in your project has been changed.',
      actionLabel: 'Got it',
      ...(raw.trim() === '' ? {} : { details: raw }),
    };
  }
  return {
    what: 'I could not do that to your project’s versions.',
    because: 'I have stopped where I was. Nothing has been changed.',
    actionLabel: 'Got it',
    ...(details === undefined ? {} : { details }),
  };
}

/** A failure while getting a project ready. The reason goes through the shell's
 *  own translation first — a project that could not fetch what it needs usually
 *  failed for a reason we already have words for — and falls back to the
 *  sentence the preview module wrote. The raw output never leaves `details`. */
export function couldNotShow(cause: unknown): Trouble {
  const said = cause instanceof ShowError ? cause.message : showSays.didNotFinish;
  const raw = cause instanceof ShowError ? cause.details : detailsOf(cause) ?? '';
  return (
    knownTrouble(raw, raw) ?? {
      what: said,
      because:
        'Something in your project stopped part way through, so there is nothing finished to look at yet. Tell me what you were expecting and I will take a look.',
      actionLabel: 'Got it',
      ...(raw.trim() === '' ? {} : { details: raw }),
    }
  );
}

export const NO_EDITOR: Trouble = {
  what: 'I could not find a code editor on this computer.',
  because:
    'Nothing I recognise is installed, so there is nothing for me to open your folder in. You can still open the folder itself.',
  actionLabel: 'Got it',
};

export function couldNotOpenEditor(name: string, cause: unknown): Trouble {
  return {
    what: `I could not open ${name}.`,
    because:
      'It is installed, but this computer would not start it just now. Opening the folder and dragging it in does the same thing.',
    actionLabel: 'Got it',
    details: detailsOf(cause),
  };
}

/** Said when a terminal is written to after it has ended or was never here. */
export const NO_TERMINAL: Trouble = {
  what: 'That terminal is not open any more.',
  because: 'It ended, or the window it belonged to is gone. Open a new one from the same place.',
  actionLabel: 'Got it',
};

/** Said when a conversation is asked about a checkout it does not have. Naming
 *  it plainly beats acting on one belonging to somebody else. */
export const NO_CHECKOUT_HERE =
  'This conversation is working in the project folder itself, so there is no separate copy of it to bring back or throw away.';

export const NO_SUCH_ENTRY: Trouble = {
  what: reviewWords.gone,
  because: 'It may have been answered in another window, or the conversation behind it closed.',
  actionLabel: 'Got it',
};

export const REVIEW_WORK_GONE: Trouble = {
  what: 'The work behind this is not in the project any more.',
  because: 'Its checkout has been landed or thrown away, so there is nothing left to carry over.',
  actionLabel: 'Got it',
};

/** Asked to install in a folder with no manifest at its root. Not an error —
 *  there is simply no install to run, and saying so beats running nothing. */
export const NOTHING_TO_INSTALL: Trouble = {
  what: 'There is nothing here to install.',
  because:
    'No lockfile or package manifest was found at the top of this checkout, so there is no install for me to run.',
  actionLabel: 'Got it',
};
