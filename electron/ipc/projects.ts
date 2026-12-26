/** Opening projects, and the files in them. */

import { app, dialog, shell } from 'electron';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { paletteFrom } from '../../src/design/artifacts';
import { forgetEverything } from '../../src/diff/capture';
import {
  cannotOpen,
  everythingIn,
  looksBinary,
  markChanged,
  tooBig,
} from '../../src/files/listing';
import {
  CHANNEL,
  type FilesRead,
  type Hatches,
  type OpenedProject,
  type Overview,
  type RecentProject,
  type RepoOverview,
  type ShowOutcome,
  type StyleToken,
  type TextRead,
  whereIn,
} from '../../src/lib/ipc';
import { type Page, pagesIn } from '../../src/preview/pages';
import { makeAndServe } from '../../src/preview/show';
import { openWith } from '../../src/shell/editors';
import { ALWAYS_TEMPLATE, isAlwaysFile } from '../../src/work/always';
import { changedAcross, SEVERAL_CHILDREN } from '../childRepos';
import { fileKey, fileRevision, listingKey, listRevision } from '../services/readings';
import { readTokensFor } from '../services/tokens';
import { awayDesks, forgetNote } from '../shell/away-desk';
import { sayPointed } from '../shell/browser';
import { folderFor } from '../shell/checkouts';
import {
  atPage,
  cannotShowFile,
  fileInProject,
  fileReadings,
  filesUnder,
  inside,
  insideFolder,
  listingReadings,
} from '../shell/files';
import {
  artifactsIn,
  previewForPanel,
  readBranches,
  readGitStatus,
  readGitStatusWithLines,
  readRepoOverview,
} from '../shell/git';
import { openProject } from '../shell/open-project';
import {
  editor,
  editorsHere,
  recents,
  rememberedProjects,
  terminalsHere,
} from '../shell/preferences';
import { projectAt, workspaces } from '../shell/projects';
import { mainWindow, tell } from '../shell/window';
import {
  couldNotOpenEditor,
  couldNotShow,
  done,
  fail,
  NO_EDITOR,
  NOT_A_FOLDER,
  NOTHING_OPEN,
  NOTHING_TO_SHOW,
  PICKER_FAILED,
  SEVERAL_PROJECTS,
} from '../shell/words';
import type { Handle } from './handle';

export function registerProjects(handle: Handle): void {
  handle<OpenedProject>(CHANNEL.openProject, async (_event, args) => {
    const [path] = args;
    if (typeof path !== 'string' || path.trim() === '') return fail(NOT_A_FOLDER);
    return openProject(path);
  });

  handle<readonly RecentProject[]>(CHANNEL.recentProjects, async () =>
    done(await rememberedProjects()),
  );

  handle<readonly RecentProject[]>(CHANNEL.forgetProject, async (_event, args) => {
    const [path] = args;
    if (typeof path === 'string' && path.trim() !== '') {
      // The list, and only the list. Nothing of theirs on disk is touched, ever.
      await (await recents()).forget(path);
      workspaces.close(resolve(path));
      // Ours, though, goes. Somebody who has just said "I am done with this
      // project" should not be left holding a folder of our screenshots of it.
      await forgetEverything(resolve(path));
      // And nothing of theirs goes on happening on its own for a project they
      // have just put down.
      const desk = awayDesks.get(resolve(path));
      if (desk !== undefined) {
        for (const run of desk.runs.values()) {
          run.held.stop();
          run.session?.dispose();
        }
        for (const piece of desk.bench.pieces) forgetNote(desk, piece.id);
        for (const held of desk.chain.waiting) forgetNote(desk, held.id);
        await desk.bench.clear().catch(() => undefined);
        awayDesks.delete(resolve(path));
      }
    }
    return done(await rememberedProjects());
  });

  handle<Overview>(CHANNEL.overview, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) {
      return done({ git: null, preview: null, artifacts: [], swatches: [], styles: null });
    }
    // A parallel conversation works in its own checkout. The right panel must
    // describe the folder its agent is actually changing, not always the
    // project's primary checkout — otherwise a successful `git switch` looks
    // like it never happened.
    // The same folder the design view saves into, so what is shown and what is
    // written are never two different projects.
    //
    // This one folder is the whole answer: the branch, the files behind the
    // artifacts, the palette and the preview address are all read out of it, so
    // one panel can never describe two folders at once.
    const cwd = folderFor(open, where);
    // Several projects in one folder: each child answers where it lives, so the
    // panel can say which repositories the folder holds. The parent has no
    // repository of its own, and nothing at the parent is served.
    const many = open.held.childRepos.length >= SEVERAL_CHILDREN;
    const repos = many
      ? (await Promise.all(open.held.childRepos.map(readRepoOverview))).filter(
          (one): one is RepoOverview => one !== null,
        )
      : undefined;
    const made = await artifactsIn(cwd, open.held.looking.files);
    // A palette is only a palette once its colours have been read, and it is the
    // one artifact worth opening a file for.
    const palette = made.find((one) => one.kind === 'palette') ?? null;
    const swatches =
      palette === null
        ? []
        : paletteFrom(await readFile(join(cwd, palette.path), 'utf8').catch(() => ''));
    const git = many ? null : await readGitStatusWithLines(cwd);
    return done({
      git:
        git === null
          ? null
          : { ...git, branches: await readBranches(cwd) },
      ...(repos === undefined ? {} : { repos }),
      preview: previewForPanel(open.held.serving, cwd, repos),
      artifacts: made,
      swatches,
    });
  });

  /** Everything the project holds. Nothing open is an empty list rather than a
   *  failure: the panel simply has nothing to draw. */
  handle<FilesRead>(CHANNEL.projectFiles, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done({ files: [], revision: '' });
    // The folder the conversation works in, not the project root: a chat in its
    // own copy is shown the files it is actually changing.
    const folder = folderFor(open, where);
    const children = open.held.childRepos;
    // A folder holding several projects has no git of its own to ask; each
    // child is asked where it lives, and its files are spelled the way the
    // parent's listing spells them — `backend/src/app.ts` — so the markers
    // land on the right rows. Only while the listing is the parent folder
    // itself: a named child or a chat's own copy is marked from its own status.
    const several = children.length >= SEVERAL_CHILDREN && folder === open.path;
    const [walked, changed] = await Promise.all([
      everythingIn(folder, insideFolder),
      several
        ? Promise.all(children.map((one) => readGitStatus(one.path))).then((statuses) =>
            changedAcross(
              children.map((one, at) => ({ rel: one.rel, files: statuses[at]?.files ?? [] })),
            ),
          )
        : readGitStatus(folder).then((status) => status?.files ?? []),
    ]);
    const files = markChanged(walked.files, changed);
    /* What this listing was read from, so the window can tell whether the
       folder has moved under it: the folder, and every name and size in it. An
       editor writing a file of the same length is not in here — that is what
       the open file's own revision is for, since it is the bytes that matter
       once somebody is reading one. */
    const revision = listRevision([
      folder,
      ...files.map((one) => `${one.path} ${String(one.size)}`),
      ...changed.map((one) => one.path),
    ]);
    listingReadings.note(listingKey(folder), revision);
    return done({ files, revision });
  });

  /** One file, to read. Everything that could go wrong here — a location
   *  outside the project, a file too big, bytes that are not text — comes back
   *  as a sentence instead of content.
   *
   *  `args[1]` is the revision the window last read this file at, when it has
   *  one. A file that no longer matches it is answered as it is now, with
   *  `changed` set: an editor or a terminal writing the same path between two
   *  looks must not leave the old bytes drawn as the current ones. */
  handle<TextRead>(CHANNEL.fileText, async (_event, args) => {
    const [path, expect] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof path !== 'string' || path.trim() === '') {
      return fail(cannotShowFile(cannotOpen.gone));
    }
    // Out of the conversation's own folder, so a chat working in a copy opens
    // the version it is changing rather than the project's.
    const folder = folderFor(open, where);
    const full = await fileInProject(folder, path);
    if (full.full === undefined) return fail(cannotShowFile(full.because));

    const found = await stat(full.full).catch(() => null);
    if (found === null || !found.isFile()) return fail(cannotShowFile(cannotOpen.gone));
    if (tooBig(found.size)) return fail(cannotShowFile(cannotOpen.tooBig));

    const bytes = await readFile(full.full).catch(() => null);
    if (bytes === null) return fail(cannotShowFile(cannotOpen.gone));
    if (looksBinary(bytes)) return fail(cannotShowFile(cannotOpen.notText));
    const revision = fileRevision(bytes);
    const read = fileReadings.note(fileKey(folder, path), revision);
    return done({
      path,
      text: bytes.toString('utf8'),
      revision,
      changed: read.changed && typeof expect === 'string' && expect !== revision,
    });
  });

  handle<Hatches>(CHANNEL.hatches, async () => done({ editor: (await editor())?.name ?? null }));

  /**
   * The escape hatch, D2.
   *
   * `open -a` rather than a CLI shim, and the folder rather than a file: an app
   * launched from the Dock has none of a shell's PATH, so `code` is missing on
   * machines that plainly have VS Code — see src/shell/editors.ts.
   *
   * `shell.openPath` is deliberately not used for the editor case, because it
   * would open the folder in whatever the *system* has associated with folders,
   * which is the Finder, which is the other button.
   */
  /** Every editor and terminal on this machine, so a row can offer the choice
   *  rather than the app taking whichever it found first. */
  handle<{ editors: readonly string[]; terminals: readonly string[] }>(
    CHANNEL.appsHere,
    async () =>
      done({
        editors: (await editorsHere()).map((one) => one.name),
        terminals: (await terminalsHere()).map((one) => one.name),
      }),
  );

  handle<null>(CHANNEL.openInEditor, async (_event, args) => {
    const [file] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const found = await editor();
    if (found === null) return fail(NO_EDITOR);
    // One file when one was named, and only ever one inside the project — a
    // path from the window is not a path to trust with `open -a`.
    const base = folderFor(open, where);
    const target = typeof file === 'string' && file !== '' ? inside(base, file) : base;
    if (target === null) return fail(NOTHING_OPEN);
    // A file the project has not written yet opens as nothing at all, which is
    // what "Things this project always does" did before anybody had any. It is
    // made first, with enough in it to edit.
    if (isAlwaysFile(target)) {
      await mkdir(dirname(target), { recursive: true }).catch(() => undefined);
      await writeFile(target, ALWAYS_TEMPLATE, { flag: 'wx' }).catch(() => undefined);
    }
    try {
      await openWith(found, target);
      return done(null);
    } catch (cause) {
      return fail(couldNotOpenEditor(found.name, cause));
    }
  });

  handle<null>(CHANNEL.revealFolder, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    // Opens the folder itself rather than selecting it in its parent. Somebody
    // asking to see their project wants to be inside it.
    const trouble = await shell.openPath(folderFor(open, where));
    if (trouble !== '') {
      return fail({
        what: 'I could not open that folder.',
        because: 'This computer would not show it to me just now.',
        actionLabel: 'Got it',
        details: trouble,
      });
    }
    return done(null);
  });

  handle<readonly Page[]>(CHANNEL.pages, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done([]);
    return done(pagesIn(await filesUnder(folderFor(open, where))));
  });

  handle<ShowOutcome>(CHANNEL.show, async (_event, args) => {
    const [at] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_TO_SHOW);
    // Several projects in one folder: there is nothing at the parent to serve,
    // so the call has to name the project whose row was pressed.
    const folder = folderFor(open, where);
    if (folder === open.path && open.held.childRepos.length >= SEVERAL_CHILDREN) {
      return fail(SEVERAL_PROJECTS);
    }

    // One at a time per project. Pressing it again means "show me what it looks
    // like now", so the old one goes and a new one takes its place.
    await open.held.serving?.stop();
    open.held.serving = null;

    try {
      const outcome = await makeAndServe({
        folder,
        says: tell,
        // Every serving can be pointed at; the page only listens once the
        // address says so, which is what the button does.
        onPointed: sayPointed,
      });
      if (outcome.kind === 'unsure') return done({ kind: 'unsure', question: outcome.question });
      open.held.serving = outcome.serving;
      // The page belongs inside this app now, drawn in the pane beside the
      // conversation. The window points the pane at the served address and
      // opens it; nothing opens in a separate browser window. Pointing is
      // already wired into the pane's view, so only the address needs to
      // travel back.
      const address = atPage(outcome.serving.address, at);
      return done({ kind: 'showing', name: open.name, address });
    } catch (cause) {
      return fail(couldNotShow(cause));
    }
  });

  handle<string | null>(CHANNEL.chooseFolder, async () => {
    if (mainWindow === null || mainWindow.isDestroyed()) return fail(PICKER_FAILED);
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: 'Which folder should I work in?',
      buttonLabel: 'Work here',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: workspaces.current?.path ?? app.getPath('home'),
    });
    if (picked.canceled) return done(null);
    return done(picked.filePaths[0] ?? null);
  });

  /** The custom properties this project's stylesheets declare.
   *
   * Read from the lane's own folder, so a conversation working in a copy reads
   * the sheet that copy is styled by rather than the project's. */
  handle<{ tokens: StyleToken[]; sheets: number } | null>(CHANNEL.tokensRead, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const read = await readTokensFor(folderFor(open, where)).catch(() => null);
    return done(read === null ? null : { tokens: [...read.tokens], sheets: read.sheets });
  });
}
