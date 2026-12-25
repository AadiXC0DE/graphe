import { cloneElement, Fragment, useEffect, useMemo, useState, type ReactElement } from 'react';
import { bridge } from '../lib/bridge';
import type { Conversation, NewerVersion, ProjectItem, RecentProject } from '../lib/ipc';
import { runMark } from '../domain/conversations';
import { agoBriefly, agoInSentence } from '../lib/when';
import type { Reference } from '../lib/projects';
import { continuationWords } from '../work/continuing';
import { byDay, foldOlder, matching, needsDayLabels, needsSearch } from '../lib/shelf';
import { keepAsking, mergeInto, offersOwnCopy, OWN_COPY_WORDS } from '../lib/owncopy';
import { MOST_SHOWN } from './ProjectPicker';
import './Sidebar.css';
import { keyed, folderName } from '../lib/here';

/** A conversation as the shelf reads it. Whether one has been put away is the
 *  shell's to know — it fills this in from the registry on every listing — so
 *  the shelf never has to remember what it archived itself. */
type ShelfConversation = Conversation & { archived?: boolean };

/** The words the shelf's own controls use. The three operations keep the names
 *  they have everywhere else; only the ones invented here live here. */
const NO_PINS: readonly string[] = [];

export const ACTS_WORDS = {
  /** What the row's one control opens. Three operations on one line, so it is
   *  the operations and not a description of them. */
  opener: 'More',
  pin: 'Pin',
  unpin: 'Unpin',
  pinHint: 'Keep at the top of the list',
  pinned: 'Pinned',
  archived: 'Archived',
  archivedHint: 'Show the conversations you put away',
  unarchiveHint: 'Back into the list',
  /** Said under a row whose Fork cannot be pressed. A fork taken mid-turn
   *  copies a conversation that had not finished happening. */
  forkWaits: 'Fork waits until this conversation stops working.',
  /** The press that ends a turn, and the word the row uses while one is going.
   *  Stop is its own action: closing a tab leaves a running conversation
   *  running, so this is the only thing that ends one. */
  stop: 'Stop',
  stopHint: 'End the turn this conversation is in the middle of',
  working: 'Working',
  /** Said under a row whose run was cut off by the app stopping. Not the same
   *  as working and not the same as quiet: something was asked for and did not
   *  finish, and a row that showed a bare timestamp for it read as a chat
   *  sitting still. */
  interrupted: 'Interrupted',
  /** The other way to start a second line of work from this row: in a copy of
   *  the project, on a branch of its own, rather than in the same files. The
   *  card behind it is the one that already exists. */
  worktree: 'New worktree',
  worktreeHint: 'Start a conversation in a copy of this project instead',
  /** The chats a canvas opened for its lanes, and where they come from. */
  canvas: 'From a canvas',
  canvasHint: 'The conversations a canvas opened for its runs',
  /** Said under the row's own menu, where the choice is between carrying on in
   *  the same files and starting in a copy. A sentence rather than a label:
   *  this one is the thing a fork does not do, and it is worth a line. */
  forkSharesFiles:
    'A fork branches the conversation, not the project: both chats work in the same files, and nothing already changed is rewound.',
} as const;

/** What is asked of the conversations in one row, in one place. Left out
 *  together: a shelf that can be asked to continue one but not to put it away
 *  is a shelf with half a menu on every row. */
type Acts = {
  onContinueConversation: (path: string) => void;
  onForkConversation: (path: string) => void;
  onArchiveConversation: (path: string, on: boolean) => void;
  /** Left out where the shelf cannot end a run; the row then offers no Stop. */
  onStopConversation?: (path: string) => void;
  /** Left out where there is no card behind it, and where git is missing —
   *  a copy of a project is made with git. */
  onNewWorktree?: () => void;
};

type Props = {
  projects: readonly RecentProject[];
  openPath: string | null;
  onOpen: (project: RecentProject) => void;
  onBrowse: () => void;
  /** What the agent has been given to work from, this sitting, in this chat. */
  pinned: readonly Reference[];
  /** What this project offers every chat in it. A chat's own references are
   *  the conversation's; these belong to the project, and every new chat is
   *  given them. Empty is the ordinary day. */
  shared?: readonly ProjectItem[];
  /** Give one of this chat's own references to the whole project. Optional: a
   *  shelf that cannot is still whole, and then the band is a list. */
  onShare?: (one: Reference) => void;
  /** And take one off the project's list. */
  onStopSharing?: (id: string) => void;
  /** The conversations this project has had, newest first. */
  conversations: readonly ShelfConversation[];
  /** Which one is on screen, by its own path. */
  openConversation: string | null;
  onOpenConversation: (path: string) => void;
  onNewConversation: () => void;
  /** Start a conversation carrying one editable note about where this one got
   *  to. Optional: a shelf that cannot yet offer it is still whole. */
  onContinueConversation?: (path: string) => void;
  /** And the same history in a conversation of its own. */
  onForkConversation?: (path: string) => void;
  /** Out of the list, or back into it. Never close, and never delete. */
  onArchiveConversation?: (path: string, on: boolean) => void;
  /** Held at the top, newest pin first, by transcript. */
  pinnedChats?: readonly string[];
  onPinConversation?: (path: string, on: boolean) => void;
  /** End the run in one of them, named rather than whichever is in front. The
   *  press that belongs beside a row still working, and the only way to end a
   *  turn whose tab has been closed. */
  onStopConversation?: (path: string) => void;
  /** The conversations working right now, by their own path. A fork of one of
   *  them is refused: a fork taken mid-turn copies something that had not
   *  finished happening. */
  working?: readonly string[];
  /** Start a conversation in a copy of the project, on a branch of its own.
   *  Optional: a shelf that cannot yet offer it is still whole. */
  onNewWorktree?: () => void;
  /** Throw one away. Optional so a shelf that cannot yet is still whole. */
  onDeleteConversation?: (path: string) => void;
  /** Whether the conversation on screen is working on its own copy of the
   *  project. Only the shell knows, and only about that one. */
  ownCopy?: boolean;
  /** The two ways out of a copy. Both act on the conversation on screen. */
  onBringWorkBack?: (path: string) => void;
  onThrowWorkAway?: (path: string) => void;
  /** Open the quieter controls — skills, spend, the rest. */
  onSettings?: () => void;
  /** Whether the shelf is expanded or reduced to its mark. ⌘B does the same
   *  thing as pressing the mark, and the two are one control. */
  open: boolean;
  onToggle: () => void;
  /** The three things the strip can still reach when it is folded. Each one is
   *  left out of the strip when it has nowhere to go. */
  onAsk?: () => void;
  onHistory?: () => void;
  /** The github pull requests and issues of the project in front. */
  onReviews?: () => void;
  /** Finished work waiting to be looked at, and how many pieces of it. */
  onReviewQueue?: () => void;
  reviewsWaiting?: number;
  /** The canvases this project has drawn. Optional: a shelf that cannot yet
   *  offer it is still whole. */
  onCanvas?: () => void;
  /** Skills stay close to the work, but open as a library rather than another
      permanent section competing with conversations. */
  onSkills?: () => void;
  /** Where more can be added. Down here as well as under the project's name,
   *  because nobody finds it in a menu they never open. */
  onAddMore?: () => void;
  /** The project's files, in the panel. */
  onFiles?: () => void;
  /** The commands the agent ran, and every server it left running. */
  onCommands?: () => void;
  /** The clock, so a test of the day headings means something. */
  now?: number;
};

type Place = {
  id: string;
  name: string;
  tip: string;
  on: (() => void) | undefined;
  icon: React.ReactNode;
  count?: number;
};

/** What the band above the conversations is called, and what the two lists in
 *  it are. Which of the two a thing is in is the whole question the band
 *  answers: a chat's own references were given to that chat, and what the
 *  project shares is given to every chat in it. */
export const CONTEXT_WORDS = {
  title: 'Context',
  /** What this chat was given to work from. */
  mine: 'This chat',
  /** What the project offers every new chat, labelled as the plan asks. */
  project: 'Project context',
  share: 'Share with project',
  shareHint: 'Give this to every chat in the project, including ones started later.',
  unshare: 'Stop sharing',
  unshareHint: 'Take it off the project’s list. This chat keeps what it was given.',
} as const;

/** One thing in the Context band: something this chat was sent or worked from,
 *  or something the project offers every chat. A reference belongs to the
 *  conversation it was brought into; the others belong to the project, and the
 *  press beside each one is how a thing changes hands. */
function Pin({
  one,
  action,
}: {
  one: { id: string; name: string; note: string; kind?: Reference['kind']; preview?: string };
  action?: { label: string; hint: string; onPress: () => void };
}) {
  return (
    <li className="shelf__pin">
      {one.kind === 'image' && one.preview !== undefined ? (
        <img className="shelf__thumb" src={one.preview} alt="" />
      ) : (
        <span className="shelf__thumb shelf__thumb--none" aria-hidden="true" />
      )}
      <span className="shelf__rowname">{one.name}</span>
      {action === undefined ? null : (
        <button
          type="button"
          className="shelf__share"
          onClick={action.onPress}
          title={action.hint}
          aria-label={`${action.label}: ${one.name}`}
        >
          {action.label}
        </button>
      )}
    </li>
  );
}

function PlusMark() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 3.5v9M3.5 8h9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/** A line leaving another, which is what a worktree is. */
function BranchMark() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4.5 5v6M4.5 9.5c0-2.4 7-1 7-4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="4.5" cy="3.5" r="1.5" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="4.5" cy="12.5" r="1.5" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="11.5" cy="4" r="1.5" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

/** The places the shelf can go, in the one order both states draw. Two
 *  hand-written lists had drifted into two orders, and the strip had no way to
 *  reach finished work at all. */
function placesOf(p: Props): readonly Place[] {
  return [
    { id: 'ask', name: 'Find anything', tip: `Find anything (${keyed('mod+k')})`, on: p.onAsk, icon: <FindIcon /> },
    { id: 'history', name: 'History', tip: 'Commits, branch by branch', on: p.onHistory, icon: <HistoryIcon /> },
    {
      id: 'review',
      name: 'Review',
      tip: 'Finished work waiting for you',
      on: p.onReviewQueue,
      icon: <ReviewIcon />,
      count: p.reviewsWaiting,
    },
    {
      id: 'canvas',
      name: 'Canvas',
      tip: 'Canvas',
      on: p.onCanvas,
      icon: <CanvasIcon size={16} />,
    },
    { id: 'reviews', name: 'Pull requests', tip: 'Pull requests and issues', on: p.onReviews, icon: <PullIcon /> },
    { id: 'skills', name: 'Skills', tip: 'Skills', on: p.onSkills, icon: <SkillsIcon /> },
    { id: 'files', name: 'Project files', tip: `Project files (${keyed('mod+shift+f')})`, on: p.onFiles, icon: <FilesIcon /> },
    { id: 'commands', name: 'Commands', tip: `Commands (${keyed('mod+`')})`, on: p.onCommands, icon: <CommandsIcon /> },
    { id: 'more', name: 'Add-ons', tip: 'Browse add-ons', on: p.onAddMore, icon: <AddIcon /> },
    { id: 'settings', name: 'Settings', tip: 'Settings', on: p.onSettings, icon: <SettingsIcon /> },
  ].filter((one) => one.on !== undefined) as Place[];
}

/**
 * The shelf: which project, and everything said in it.
 *
 * Chat is how the work happens, so the shelf is the conversations and the way
 * to another folder, and nothing else. Anything about the project itself — what
 * it is made of, what it looks like, where it has been — lives in the panel on
 * the right, which is where somebody goes to look rather than to navigate.
 *
 * It collapses to a strip, so a small window can give the conversation
 * everything. Folded it keeps the mark and the few things worth reaching
 * without unfolding first. No animation either way: toggling a sidebar is a
 * thing people do constantly.
 */
export default function Sidebar(props: Props) {
  const {
  projects,
  openPath,
  onOpen,
  onBrowse,
  pinned,
  shared = [],
  onShare,
  onStopSharing,
  conversations,
  openConversation,
  onOpenConversation,
  onNewConversation,
  onContinueConversation,
  onForkConversation,
  onArchiveConversation,
  pinnedChats = NO_PINS,
  onPinConversation,
  onStopConversation,
  working = [],
  onNewWorktree,
  onDeleteConversation,
  ownCopy = false,
  onBringWorkBack,
  onThrowWorkAway,
  open,
  onToggle,
  now,
  } = props;
  const every = useMemo(() => placesOf(props), [props]);
  const ask = every.find((one) => one.id === 'ask');
  const places = every.filter((one) => one.id !== 'ask');
  /* The five most recent, and always the one that is open. */
  const listed = useMemo(() => {
    const recent = projects.slice(0, MOST_SHOWN);
    /* A folder opened a moment ago may not be on the list yet, and its
       conversations still need somewhere to hang. */
    const here: RecentProject | undefined =
      projects.find((one) => one.path === openPath) ??
      (openPath === null
        ? undefined
        : { path: openPath, name: folderName(openPath), lastOpenedAt: 0, lastSpend: null, missing: false, branch: null });
    return here === undefined || recent.includes(here) ? recent : [here, ...recent.slice(0, MOST_SHOWN - 1)];
  }, [projects, openPath]);
  const [term, setTerm] = useState('');
  /** Which row has an "are you sure" standing over it, by its own path. */
  const [asking, setAsking] = useState<string | null>(null);
  const asked = keepAsking(asking, openConversation);
  /** What a merge from this row would say: the copy it is in, and the project
   *  it lands in. The folder a copy lives in is named after the conversation,
   *  so the title is the name people will recognise. */
  const mergeLabel = (title: string): string =>
    mergeInto({
      source: title,
      target: openPath === null ? 'your project' : folderName(openPath),
    });
  /** Which row has its actions open, by its own path. One at a time: the shelf
   *  is a list, and a stack of open menus over it is not. */
  const [menuAt, setMenuAt] = useState<string | null>(null);
  /** Whether the archived ones are showing. Shut by default: they are out of
   *  the list because somebody put them there. */
  const [showingArchived, setShowingArchived] = useState(false);
  /** Whether a canvas's own conversations are showing. Shut by default: they are
   *  the shell's, and somebody reading the shelf wants their own chats. */
  const [showingCanvas, setShowingCanvas] = useState(false);
  const workingHere = useMemo(() => new Set(working), [working]);
  /* The conversations in two: the ones the days draw, and the ones somebody put
     away. The shell marks them on their own row, so this survives a restart and
     is right for a chat archived from another window. */
  const [onTheList, kept, fromCanvases] = useMemo(() => {
    const listed: ShelfConversation[] = [];
    const away: ShelfConversation[] = [];
    const canvas: ShelfConversation[] = [];
    for (const one of conversations) {
      if (one.archived === true) away.push(one);
      // A canvas lane's chat was opened by the shell rather than by somebody in
      // this list, so it belongs under the canvas that made it. Among ordinary
      // chats it reads as a conversation nobody started.
      else if (one.lineage?.kind === 'flow') canvas.push(one);
      else listed.push(one);
    }
    return [listed, away, canvas] as const;
  }, [conversations]);
  const acts: Acts | null =
    onContinueConversation === undefined ||
    onForkConversation === undefined ||
    onArchiveConversation === undefined
      ? null
      : {
          onContinueConversation,
          onForkConversation,
          onArchiveConversation,
          ...(onStopConversation === undefined ? {} : { onStopConversation }),
          ...(onNewWorktree === undefined ? {} : { onNewWorktree }),
        };

  /** What a conversation's mark on the line says about it. */
  const nodeFor = (one: ShelfConversation): 'working' | 'interrupted' | 'here' | 'rest' => {
    const mark = runMark(one.state ?? 'unloaded');
    if (workingHere.has(one.path) || mark === 'working') return 'working';
    if (mark === 'interrupted') return 'interrupted';
    return one.path === openConversation ? 'here' : 'rest';
  };

  const searchable = needsSearch(onTheList.length);
  const found = useMemo(
    () => (searchable ? matching(onTheList, term) : onTheList),
    [onTheList, searchable, term],
  );
  const days = useMemo(() => {
    const at = now ?? Date.now();
    const held = pinnedChats.flatMap((path) => found.filter((one) => one.path === path));
    const rest = held.length === 0 ? found : found.filter((one) => !held.includes(one));
    // Past a month nobody is looking for Tuesday, so the dates stop and the
    // search field takes over.
    const dated = foldOlder(byDay(rest, at), at);
    return held.length === 0 ? dated : [{ key: 'pinned', label: ACTS_WORDS.pinned, items: held }, ...dated];
  }, [found, now, pinnedChats]);
  const labelled = needsDayLabels(days) || days[0]?.key === 'pinned';

  /* Everything said in the open folder, newest first, strung on one line. */
  const said = (
    <section className="shelf__band shelf__band--scroll" aria-label="Conversations">
      {/* The field waits until a column of names is too long to read at
          a glance; before that it is one more thing in the way. */}
      {searchable ? (
        <input
          className="shelf__find"
          type="search"
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          placeholder="Find a conversation"
          aria-label="Find a conversation"
        />
      ) : null}
      {conversations.length === 0 ? (
        <p className="shelf__none">No conversations yet</p>
      ) : found.length === 0 ? (
        // Everything here has been archived, or the term matches nothing.
        // The row below says where the archived ones went, so with no
        // term there is nothing to explain.
        term.trim() === '' ? null : <p className="shelf__none">Nothing here matches that.</p>
      ) : (
        days.map((day) => (
          <div className="shelf__day" key={day.key}>
            {labelled ? <h3 className="shelf__daylabel">{day.label}</h3> : null}
            <ul className="shelf__list">
              {day.items.map((one) => (
                <Fragment key={one.id}>
                  <li className={`shelf__convo ${one.lineage?.kind === 'fork' ? 'shelf__convo--fork' : ''}`}>
                    <span className={`shelf__node shelf__node--${nodeFor(one)}`} aria-hidden="true" />
                    <button
                      type="button"
                      className={`shelf__row ${one.path === openConversation ? 'shelf__row--here' : ''}`}
                      title={`${one.title}, ${agoInSentence(one.at)}`}
                      onClick={() => {
                        setAsking(null);
                        onOpenConversation(one.path);
                      }}
                    >
                      <span className="shelf__rowname">{one.title}</span>
                      {/* A turn in flight is the shell's fact, not the
                          window's: a conversation whose tab was closed is
                          still working, and a row that stopped saying so
                          made it look like a chat sitting still. A run
                          the app was killed in the middle of is the other
                          half: it is not working any more and it did not
                          finish, so it is marked rather than dated. */}
                      <span className="shelf__rowsub">
                        {workingHere.has(one.path) ||
                        runMark(one.state ?? 'unloaded') === 'working'
                          ? ACTS_WORDS.working
                          : runMark(one.state ?? 'unloaded') === 'interrupted'
                            ? ACTS_WORDS.interrupted
                            : agoBriefly(one.at, now)}
                      </span>
                    </button>
                    {acts === null ? null : (
                      <button
                        type="button"
                        className="shelf__rowacts"
                        title={ACTS_WORDS.opener}
                        aria-label={`More for “${one.title}”`}
                        aria-expanded={menuAt === one.path}
                        aria-haspopup="menu"
                        onClick={(event) => {
                          event.stopPropagation();
                          setMenuAt((was) => (was === one.path ? null : one.path));
                        }}
                      >
                        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                          <circle cx="2.5" cy="6" r="1" fill="currentColor" />
                          <circle cx="6" cy="6" r="1" fill="currentColor" />
                          <circle cx="9.5" cy="6" r="1" fill="currentColor" />
                        </svg>
                      </button>
                    )}
                    {onDeleteConversation === undefined ? null : (
                      <button
                        type="button"
                        className="shelf__forget"
                        title="Delete conversation"
                        aria-label={`Throw away “${one.title}”`}
                        onClick={(event) => {
                          event.stopPropagation();
                          onDeleteConversation(one.path);
                        }}
                      >
                        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                          <path
                            d="M3 3l6 6M9 3l-6 6"
                            stroke="currentColor"
                            strokeWidth="1.4"
                            strokeLinecap="round"
                          />
                        </svg>
                      </button>
                    )}
                  </li>
                  {acts === null || menuAt !== one.path ? null : (
                    <Acts
                      title={one.title}
                      working={workingHere.has(one.path) || runMark(one.state ?? 'unloaded') === 'working'}
                      onContinue={() => {
                        setMenuAt(null);
                        acts.onContinueConversation(one.path);
                      }}
                      onFork={() => {
                        setMenuAt(null);
                        acts.onForkConversation(one.path);
                      }}
                      onArchive={() => {
                        setMenuAt(null);
                        acts.onArchiveConversation(one.path, true);
                      }}
                      pinned={pinnedChats.includes(one.path)}
                      {...(onPinConversation === undefined
                        ? {}
                        : {
                            onPin: (on: boolean) => {
                              setMenuAt(null);
                              onPinConversation(one.path, on);
                            },
                          })}
                      {...(acts.onStopConversation === undefined
                        ? {}
                        : {
                            onStop: () => {
                              setMenuAt(null);
                              acts.onStopConversation?.(one.path);
                            },
                          })}
                      {...(acts.onNewWorktree === undefined
                        ? {}
                        : {
                            onNewWorktree: () => {
                              setMenuAt(null);
                              acts.onNewWorktree?.();
                            },
                          })}
                    />
                  )}
                  {/* Under the row rather than another mark on it: a copy
                      of your project that nothing on screen mentions is how
                      an afternoon's work gets left behind. */}
                  {offersOwnCopy(one.path, openConversation, ownCopy) &&
                  onBringWorkBack !== undefined &&
                  onThrowWorkAway !== undefined ? (
                    <li className="shelf__owncopy">
                      <p className="shelf__owncopysays">{OWN_COPY_WORDS.says}</p>
                      {asked === one.path ? (
                        <>
                          <p className="shelf__owncopysure">{OWN_COPY_WORDS.sure}</p>
                          <div className="shelf__owncopyrow">
                            {/* Keeping it first, so it is also first for
                                the keyboard, and it carries the weight. */}
                            <button
                              type="button"
                              className="shelf__owncopydo shelf__owncopydo--keep"
                              onClick={() => setAsking(null)}
                            >
                              {OWN_COPY_WORDS.no}
                            </button>
                            <button
                              type="button"
                              className="shelf__owncopydo"
                              onClick={() => {
                                setAsking(null);
                                onThrowWorkAway(one.path);
                              }}
                            >
                              {OWN_COPY_WORDS.yes}
                            </button>
                          </div>
                        </>
                      ) : (
                        <div className="shelf__owncopyrow">
                          <button
                            type="button"
                            className="shelf__owncopydo"
                            title={mergeLabel(one.title)}
                            aria-label={mergeLabel(one.title)}
                            onClick={() => onBringWorkBack(one.path)}
                          >
                            {OWN_COPY_WORDS.bring}
                          </button>
                          <button
                            type="button"
                            className="shelf__owncopydo"
                            title={OWN_COPY_WORDS.awayHint}
                            onClick={() => setAsking(one.path)}
                          >
                            {OWN_COPY_WORDS.away}
                          </button>
                        </div>
                      )}
                    </li>
                  ) : null}
                </Fragment>
              ))}
            </ul>
          </div>
        ))
      )}
      {/* Out of the list, not out of reach: an archived conversation is
          still a conversation, and the tab, the run and the files were
          never touched. One labelled row keeps the way back, rather than
          the whole column carrying the ones somebody put away. */}
      {kept.length === 0 ? null : (
        <>
          <button
            type="button"
            className="shelf__row shelf__row--quiet shelf__archivedsays"
            aria-expanded={showingArchived}
            onClick={() => setShowingArchived((was) => !was)}
            title={ACTS_WORDS.archivedHint}
          >
            <span className="shelf__archivedmark" aria-hidden="true">
              <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
                <path
                  d="M2.5 4.5L6 8l3.5-3.5"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span className="shelf__rowname">{ACTS_WORDS.archived}</span>
            <span className="shelf__archivedcount">{String(kept.length)}</span>
          </button>
          {showingArchived ? (
            <ul className="shelf__list">
              {kept.map((one) => (
                <li className="shelf__convo" key={one.id}>
                  <button
                    type="button"
                    className={`shelf__row ${one.path === openConversation ? 'shelf__row--here' : ''}`}
                    onClick={() => onOpenConversation(one.path)}
                  >
                    <span className="shelf__rowname">{one.title}</span>
                    <span className="shelf__rowsub">{agoBriefly(one.at, now)}</span>
                  </button>
                  {onArchiveConversation === undefined ? null : (
                    <button
                      type="button"
                      className="shelf__unarchive"
                      title={ACTS_WORDS.unarchiveHint}
                      aria-label={`${continuationWords.unarchive} ${one.title}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onArchiveConversation(one.path, false);
                      }}
                    >
                      {continuationWords.unarchive}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
      {/* The chats the shell opened for a canvas: one per lane, named after
          the canvas and its branch. Shut by default — they are a canvas's
          own machinery rather than somebody's conversations, and a shelf
          that listed them among the rest would read as work nobody
          started. */}
      {fromCanvases.length === 0 ? null : (
        <>
          <button
            type="button"
            className="shelf__row shelf__row--quiet shelf__archivedsays"
            aria-expanded={showingCanvas}
            onClick={() => setShowingCanvas((was) => !was)}
            title={ACTS_WORDS.canvasHint}
          >
            <span className="shelf__archivedmark" aria-hidden="true">
              <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
                <path
                  d="M2.5 4.5L6 8l3.5-3.5"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span className="shelf__rowname">{ACTS_WORDS.canvas}</span>
            <span className="shelf__archivedcount">{String(fromCanvases.length)}</span>
          </button>
          {showingCanvas ? (
            <ul className="shelf__list">
              {fromCanvases.map((one) => (
                <li className="shelf__convo" key={one.id}>
                  <button
                    type="button"
                    className={`shelf__row ${one.path === openConversation ? 'shelf__row--here' : ''}`}
                    onClick={() => onOpenConversation(one.path)}
                  >
                    <span className="shelf__rowname">{one.title}</span>
                    <span className="shelf__rowsub">{agoBriefly(one.at, now)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </section>
  );

  return (
    <aside className={`shelf ${open ? '' : 'shelf--closed'}`} aria-label="Projects">
      {open ? (
        <>
          <div className="shelf__top">
            <span className="shelf__caption" id="shelf-projects">Projects</span>
            <button
              type="button"
              className="shelf__collapse"
              onClick={onToggle}
              aria-label="Hide sidebar"
              title={`Hide sidebar ${keyed('mod+b')}`}
            >
              <SidebarIcon size={14} />
            </button>
          </div>

          <div className="shelf__start">
            <button
              type="button"
              className="shelf__new"
              onClick={onNewConversation}
              title={`Start a conversation in this project ${keyed('mod+t')}`}
            >
              <PlusMark />
              New conversation
            </button>
            {onNewWorktree === undefined ? null : (
              <button
                type="button"
                className="shelf__newworktree"
                onClick={onNewWorktree}
                title="Start a conversation in a copy of this project"
                aria-label="New worktree"
              >
                <BranchMark />
              </button>
            )}
          </div>
          {ask === undefined ? null : (
            <button type="button" className="shelf__row shelf__row--quiet shelf__more shelf__ask" onClick={ask.on} title={ask.tip}>
              <span className="shelf__moremark" aria-hidden="true">{ask.icon}</span>
              <span className="shelf__rowname">{ask.name}</span>
              <kbd className="shelf__key">{keyed('mod+k')}</kbd>
            </button>
          )}

          {/* One tree: each folder, and under the one that is open everything
              said in it. Only this scrolls, so the way in at the top and the
              places at the foot stay put under a long history. */}
          <ul className="shelf__tree">
            {listed.map((project) => {
              const here = project.path === openPath;
              return (
                <li key={project.path} className="shelf__project">
                  <button
                    type="button"
                    className={`shelf__row shelf__row--project ${here ? 'shelf__row--project-here' : ''}`}
                    onClick={() => {
                      if (!here) onOpen(project);
                    }}
                    aria-current={here ? 'page' : undefined}
                    title={project.missing ? 'This folder is not where it was' : project.path}
                  >
                    <span className="shelf__root" aria-hidden="true" />
                    <span className={`shelf__rowname ${project.missing ? 'shelf__rowname--gone' : ''}`}>
                      {project.name}
                    </span>
                  </button>
                  {here ? said : null}
                </li>
              );
            })}
            <li>
              <button type="button" className="shelf__row shelf__row--quiet" onClick={onBrowse}>
                <span className="shelf__rowname">Open another folder…</span>
              </button>
            </li>
          </ul>

          {pinned.length === 0 && shared.length === 0 ? null : (
            <section className="shelf__band">
              <h2 className="shelf__caption">{CONTEXT_WORDS.title}</h2>
              {/* This chat's own, and the project's, each said for what it is:
                  the two used to be one list, and a reference somebody dropped
                  into one chat read as something every chat had been given. */}
              {pinned.length === 0 ? null : (
                <>
                  <h3 className="shelf__scope">{CONTEXT_WORDS.mine}</h3>
                  <ul className="shelf__list">
                    {pinned.map((one) => (
                      <Pin
                        key={one.id}
                        one={one}
                        {...(onShare === undefined
                          ? {}
                          : {
                              action: {
                                label: CONTEXT_WORDS.share,
                                hint: CONTEXT_WORDS.shareHint,
                                onPress: () => onShare(one),
                              },
                            })}
                      />
                    ))}
                  </ul>
                </>
              )}
              {shared.length === 0 ? null : (
                <>
                  <h3 className="shelf__scope">{CONTEXT_WORDS.project}</h3>
                  <ul className="shelf__list">
                    {shared.map((one) => (
                      <Pin
                        key={one.id}
                        one={one}
                        {...(onStopSharing === undefined
                          ? {}
                          : {
                              action: {
                                label: CONTEXT_WORDS.unshare,
                                hint: CONTEXT_WORDS.unshareHint,
                                onPress: () => onStopSharing(one.id),
                              },
                            })}
                      />
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}

          {/* The last row and never a band: it sits under the work rather than
              beside it, and stays put while the conversations scroll. */}
          {places.length === 0 ? null : (
            <div className="shelf__foot">
              <NewerBuild />
              {places.map((one) => (
                <button
                  key={one.id}
                  type="button"
                  className={`shelf__row shelf__row--quiet shelf__more ${one.id === 'settings' ? 'shelf__more--last' : ''}`}
                  onClick={one.on}
                  title={one.tip}
                >
                  <span className="shelf__moremark" aria-hidden="true">{one.icon}</span>
                  <span className="shelf__rowname">{one.name}</span>
                  {one.count === undefined || one.count === 0 ? null : (
                    <span className="shelf__count">{String(one.count)}</span>
                  )}
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="shelf__thin">
          <button
            type="button"
            className="shelf__mark"
            onClick={onToggle}
            aria-label="Show sidebar"
            aria-expanded={open}
            data-tip={`Show sidebar ${keyed('mod+b')}`}
          >
            <SidebarIcon />
          </button>
          <span className="shelf__thinline" aria-hidden="true" />
          <button
            type="button"
            className="shelf__act"
            onClick={onNewConversation}
            aria-label="Start a new conversation"
            data-tip="New conversation"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M8 3.5v9M3.5 8h9"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
          {every.map((one) => (
            <button
              key={one.id}
              type="button"
              className={`shelf__act ${one.id === 'settings' ? 'shelf__act--last' : ''}`}
              onClick={one.on}
              aria-label={one.name}
              data-tip={one.tip}
            >
              {cloneElement(one.icon as ReactElement<IconProps>, { size: 16 })}
              {one.count === undefined || one.count === 0 ? null : (
                <span className="shelf__actcount" aria-hidden="true">{String(one.count)}</span>
              )}
            </button>
          ))}
        </div>
      )}
    </aside>
  );
}

/**
 * What can be done with one conversation, from its row.
 *
 * A band under the row rather than a menu floating over the list: the shelf
 * scrolls under its own top edge, nothing has to be measured or pushed back
 * inside the window, and it is the shape the copy offer beside it already
 * draws in.
 *
 * Continue and Fork both start something new and leave this row alone; Archive
 * takes the row out of the list and touches nothing else. Fork is refused while
 * the conversation it would copy is still working, and the band says so rather
 * than leaving a dead button unexplained.
 */
function Acts({
  title,
  working,
  onContinue,
  onFork,
  onArchive,
  pinned,
  onPin,
  onStop,
  onNewWorktree,
}: {
  title: string;
  working: boolean;
  onContinue: () => void;
  onFork: () => void;
  onArchive: () => void;
  pinned: boolean;
  onPin?: (on: boolean) => void;
  /** Only offered while a turn really is in flight, and only by a shelf that
   *  can end one: a Stop beside a conversation that is sitting still is a
   *  press with nothing behind it. */
  onStop?: () => void;
  /** The other way to start a second line of work from this history, and left
   *  out where there is no card behind it — or where git is missing, since a
   *  copy of a project is made with git. */
  onNewWorktree?: () => void;
}) {
  return (
    <li className="shelf__acts">
      {working && onStop !== undefined ? (
        <button
          type="button"
          className="shelf__actsdo"
          title={ACTS_WORDS.stopHint}
          aria-label={`${ACTS_WORDS.stop} ${title}`}
          onClick={onStop}
        >
          {ACTS_WORDS.stop}
        </button>
      ) : null}
      <button
        type="button"
        className="shelf__actsdo"
        title={continuationWords.hint}
        aria-label={`${continuationWords.label} ${title}`}
        onClick={onContinue}
      >
        {continuationWords.label}
      </button>
      <button
        type="button"
        className="shelf__actsdo"
        disabled={working}
        title={working ? ACTS_WORDS.forkWaits : continuationWords.forkHint}
        aria-label={`${continuationWords.fork} ${title}`}
        onClick={onFork}
      >
        {continuationWords.fork}
      </button>
      {onPin === undefined ? null : (
        <button
          type="button"
          className="shelf__actsdo"
          title={ACTS_WORDS.pinHint}
          aria-label={`${pinned ? ACTS_WORDS.unpin : ACTS_WORDS.pin} ${title}`}
          onClick={() => onPin(!pinned)}
        >
          {pinned ? ACTS_WORDS.unpin : ACTS_WORDS.pin}
        </button>
      )}
      <button
        type="button"
        className="shelf__actsdo"
        title={continuationWords.archiveHint}
        aria-label={`${continuationWords.archive} ${title}`}
        onClick={onArchive}
      >
        {continuationWords.archive}
      </button>
      {/* The other way to start a second line of work on this history: in a
          copy of the project rather than in these files. The card behind it is
          the one that already exists — this is the way to it from the row
          somebody is looking at. */}
      {onNewWorktree === undefined ? null : (
        <button
          type="button"
          className="shelf__actsdo"
          title={ACTS_WORDS.worktreeHint}
          aria-label={`${ACTS_WORDS.worktree} ${title}`}
          onClick={onNewWorktree}
        >
          {ACTS_WORDS.worktree}
        </button>
      )}
      {/* Said where the choice is made. A fork branches the conversation, not
          the folder: both chats write the same files, and a change either one
          makes is a change the other will see. */}
      <p className="shelf__actsshare">{ACTS_WORDS.forkSharesFiles}</p>
      {working ? <p className="shelf__actswhy">{ACTS_WORDS.forkWaits}</p> : null}
    </li>
  );
}

/**
 * A build newer than this one, said once and quietly.
 *
 * It used to arrive as a line in whichever conversation happened to be open,
 * and with no project open it went nowhere at all. This is a row: what is out,
 * what changed, and the one command to get it, ready to copy.
 */
function NewerBuild() {
  const [out, setOut] = useState<NewerVersion | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => bridge.onNewerVersion(setOut), []);
  if (out === null) return null;
  return (
    <div className="shelf__newer">
      <span className="shelf__newername">{out.version} is out</span>
      <a
        className="shelf__newerlink"
        href={`https://github.com/AadiXC0DE/graphe/releases/tag/v${out.version}`}
        target="_blank"
        rel="noreferrer"
      >
        {out.upgrade === null ? 'Download' : 'What changed'}
      </a>
      {out.upgrade === null ? null : (
        <button
          type="button"
          className="shelf__newerlink"
          onClick={() => {
            void navigator.clipboard.writeText(out.upgrade ?? '').then(() => setCopied(true));
          }}
        >
          {copied ? 'Copied' : `Copy ${out.upgrade}`}
        </button>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------------------
   The marks. One each, so the two sidebar states draw the same list.
   --------------------------------------------------------------------------- */

type IconProps = { size?: number };

/** Two cards and the line between them: the drawing, not a paintbrush. */
function CanvasIcon({ size = 16 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="1.75" y="4" width="5.5" height="3.5" rx="1" stroke="currentColor" strokeWidth="1.3" />
      <rect x="8.75" y="8.5" width="5.5" height="3.5" rx="1" stroke="currentColor" strokeWidth="1.3" />
      <path d="M7.25 5.75h3v4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

function FindIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="7" cy="7" r="4.25" stroke="currentColor" strokeWidth="1.5" />
      <path d="m10.25 10.25 3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}


function HistoryIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="5" cy="3.75" r="1.5" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="5" cy="12.25" r="1.5" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="11" cy="12.25" r="1.5" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M5 5.25v5.5M5 7.75h3.5A2.5 2.5 0 0 1 11 10.25v.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ReviewIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3 8.2 6 11.2l7-7"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PullIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M5 2.5h6a1.5 1.5 0 0 1 1.5 1.5v8.5H5a1.5 1.5 0 0 0-1.5 1.5V4A1.5 1.5 0 0 1 5 2.5Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path d="M5 6h5M5 8.5h5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function FilesIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2.5 4.5h3l1.2 1.5h6.3v5.5H2.5z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}

/** The prompt every terminal opens with, drawn rather than typed so it sits on
 *  the same 16px grid as the rest of the marks. */
function CommandsIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="m3 4.5 3 3.5-3 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8.25 11.5h4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function AddIcon({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2.5" y="2.5" width="11" height="11" rx="3.25" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 5.75v4.5M5.75 8h4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function SettingsIcon({ size = 14 }: IconProps) {
  /* Two sliders, not a burst: eight rays cannot resolve at this size. */
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2.5 4.75h11M2.5 11.25h11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="6" cy="4.75" r="1.85" fill="var(--bg)" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="10.5" cy="11.25" r="1.85" fill="var(--bg)" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

/** The one mark that is a letter. A component like the rest, so the strip can
 *  ask every mark for 16px without knowing which is which. */
function SkillsIcon({ size = 14 }: IconProps) {
  return (
    <span aria-hidden="true" style={{ fontSize: `${String(size)}px`, lineHeight: 1 }}>
      @
    </span>
  );
}

/** The sidebar glyph every mac app uses, so both states share one control. */
function SidebarIcon({ size = 16 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2.25" stroke="currentColor" strokeWidth="1.5" />
      <path d="M6 2.75v10.5" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}
