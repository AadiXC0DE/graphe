/** What GitHub says about a project, through `gh`. */

import { spawn } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeAtomically } from '../../src/lib/atomic';
import type { PullCheck, PullComment, RepoItem, RepoLook } from '../../src/lib/ipc';
import { ended as noteEnded, started as noteStarted } from '../../src/share/spawned';
import { gitRun } from './git';

/** Run `gh` in cwd and give back its JSON stdout, or null when it is not there
 *  or not logged in. `gh` reads the person's own credentials from their keyring,
 *  so no token has to be stored, refreshed or guarded here.
 */
/** Asked and answered, or asked and not answered. Never the two as one value:
 *  a list that could not be read used to come back empty, and an empty list is
 *  read by everything above as "there are none of these", which is a different
 *  thing and a lie. */
type Asked = { ok: true; value: unknown } | { ok: false; because: string };

/** Long enough for a network call on a busy machine. It was eight seconds, and
 *  this app can hold its own event loop for longer than that while it makes a
 *  checkout — so asking github went unanswered, came back empty, and the panel
 *  said the project had no pull requests. */
const GH_PATIENCE_MS = 30_000;

export function ghJSON(
  cwd: string,
  args: readonly string[],
  fields = 'number,title,state,url,body,author,updatedAt',
): Promise<Asked> {
  return new Promise((resolve) => {
    const child = spawn('gh', [...args, '--json', fields], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let noise = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
    });
    // Kept, not dropped: when github refuses, what it said is the only thing
    // that tells somebody whether to log in again or check their connection.
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      noise = `${noise}${chunk}`.slice(-400);
    });
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      resolve({ ok: false, because: GH_WORDS.tooSlow });
    }, GH_PATIENCE_MS);
    child.on('error', () => {
      clearTimeout(timeout);
      resolve({ ok: false, because: GH_WORDS.noTool });
    });
    child.on('close', (code) => {
      clearTimeout(timeout);
      if (code !== 0) {
        const said = noise.trim().split('\n').filter((line) => line.trim() !== '').pop();
        resolve({ ok: false, because: said === undefined ? GH_WORDS.refused : said });
        return;
      }
      try {
        resolve({ ok: true, value: JSON.parse(out) });
      } catch {
        resolve({ ok: false, because: GH_WORDS.unreadable });
      }
    });
  });
}

export const GH_WORDS = {
  tooSlow: 'github did not answer in time.',
  noTool:
    'I could not start the github command (`gh`). It needs to be installed and logged in, the same one your terminal uses.',
  refused: 'github refused the request.',
  unreadable: 'github answered with something this could not read.',
} as const;

export const NOT_GITHUB = 'This folder does not look like a github repository.';

/** Which github repository this folder answers to, or `owner/name`. Read from a
 *  remote the folder already knows about, so a project with no remote or a
 *  remote that is not github is simply not a github repository.
 */
export function githubRepo(cwd: string): Promise<string | null> {
  return new Promise((resolve) => {
    const child = spawn(
      'git',
      ['config', '--get', 'remote.origin.url'],
      { cwd, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => out += chunk);
    child.stderr.resume();
    child.on('close', (code) => {
      if (code !== 0) {
        resolve(null);
        return;
      }
      const url = out.trim();
      // Accept https://github.com/o/r, git@github.com:o/r, and ssh variants.
      const m = /github\.com[/:]([^/]+)\/([^/.]+)(?:\.git)?$/.exec(url);
      const full = m === null ? null : `${m[1]}/${m[2]}`;
      resolve(full);
    });
  });
}

/** One issue or pull request, narrowed from gh's JSON to what the screen needs. */
function repoItem(raw: Record<string, unknown>, kind: 'issue' | 'pr'): RepoItem {
  const author =
    (raw['author'] as Record<string, unknown> | null)?.['login'] ?? 'unknown';
  const number = typeof raw['number'] === 'number' ? raw['number'] : 0;
  return {
    number,
    kind,
    title: typeof raw['title'] === 'string' ? raw['title'] : '',
    state: typeof raw['state'] === 'string' ? raw['state'] : '',
    url: typeof raw['url'] === 'string' ? raw['url'] : '',
    description:
      typeof raw['body'] === 'string' && raw['body'].trim() !== '' ? raw['body'] : null,
    author: typeof author === 'string' ? author : 'unknown',
    updatedAt: typeof raw['updatedAt'] === 'string' ? raw['updatedAt'] : '',
    baseRef: typeof raw['baseRefName'] === 'string' ? raw['baseRefName'] : null,
    headRef: typeof raw['headRefName'] === 'string' ? raw['headRefName'] : null,
    headSha: typeof raw['headRefOid'] === 'string' ? raw['headRefOid'] : null,
    draft: raw['isDraft'] === true,
  };
}

/** Everything the reviews screen asks about a project's repository, fetched in
 *  one call. Null when this folder is not a github repo, or gh is not ready —
 *  both are "nothing to show" rather than a failure.
 */
/** The line of work this folder is on, and the commit it sits at. A review that
 *  does not know this reads whatever happens to be checked out and reports it as
 *  the pull request. */
export async function whereThisFolderIs(
  path: string,
): Promise<{ branch: string | null; sha: string } | null> {
  const at = await gitRun(path, ['rev-parse', 'HEAD']);
  if (at.code !== 0 || at.out === undefined || at.out.trim() === '') return null;
  const named = await gitRun(path, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const branch = named.code === 0 ? (named.out ?? '').trim() : '';
  return { branch: branch === '' || branch === 'HEAD' ? null : branch, sha: at.out.trim() };
}

export async function readRepo(open: { path: string }): Promise<RepoLook> {
  try {
    const full = await githubRepo(open.path);
    if (full === null) return null;
    const split = full.split('/');
    const owner = split[0] ?? '';
    const name = split[1] ?? '';
    const issues = await ghJSON(open.path, ['issue', 'list', '-R', full, '--limit', '50']);
    const prs = await ghJSON(
      open.path,
      ['pr', 'list', '-R', full, '--limit', '50'],
      'number,title,state,url,body,author,updatedAt,baseRefName,headRefName,headRefOid,isDraft',
    );
    const rows = (asked: Asked): readonly Record<string, unknown>[] =>
      asked.ok && Array.isArray(asked.value)
        ? (asked.value as readonly Record<string, unknown>[])
        : [];
    // One sentence for whichever could not be read. Said out loud, because the
    // alternative is a panel that reports nothing where there is something.
    const trouble = !prs.ok ? prs.because : !issues.ok ? issues.because : null;
    return {
      full,
      owner,
      name,
      url: `https://github.com/${full}`,
      issues: rows(issues).map((one) => repoItem(one, 'issue')),
      prs: rows(prs).map((one) => repoItem(one, 'pr')),
      here: await whereThisFolderIs(open.path),
      trouble,
    };
  } catch {
    return null;
  }
}

/** Run `gh` for its plain stdout rather than its JSON. Same guards as `ghJSON`:
 *  a missing command, a refusal and a silence are three different sentences,
 *  and none of them is an empty string. */
export function ghText(cwd: string, args: readonly string[]): Promise<Asked> {
  return new Promise((resolve) => {
    const child = spawn('gh', [...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    noteStarted({ pid: child.pid, what: `gh ${args.join(' ')}`, kind: 'tool', project: cwd });
    let out = '';
    let noise = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      noise = `${noise}${chunk}`.slice(-400);
    });
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      resolve({ ok: false, because: GH_WORDS.tooSlow });
    }, GH_PATIENCE_MS);
    child.on('error', () => {
      clearTimeout(timeout);
      noteEnded(child.pid);
      resolve({ ok: false, because: GH_WORDS.noTool });
    });
    child.on('close', (code) => {
      clearTimeout(timeout);
      noteEnded(child.pid);
      if (code !== 0) {
        const said = noise.trim().split('\n').filter((line) => line.trim() !== '').pop();
        resolve({ ok: false, because: said === undefined ? GH_WORDS.refused : said });
        return;
      }
      resolve({ ok: true, value: out });
    });
  });
}

/** What `gh pr checks` calls a state, narrowed to the four the screen draws.
 *  Anything unrecognised is still running as far as this is concerned, which is
 *  the reading that claims the least. */
function checkState(raw: string): PullCheck['state'] {
  const word = raw.trim().toLowerCase();
  if (word === 'pass' || word === 'success' || word === 'passed' || word === 'neutral') return 'passed';
  if (word === 'fail' || word === 'failure' || word === 'failed' || word === 'error' || word === 'cancelled' || word === 'timed_out') {
    return 'failed';
  }
  if (word === 'skipping' || word === 'skipped') return 'skipped';
  return 'pending';
}

/** The checks on one pull request. `gh pr checks` exits non-zero when a check
 *  failed and when there are none at all, so the rows it printed matter more
 *  than the code: an answer with rows is an answer. */
export async function readChecks(cwd: string, full: string, number: number): Promise<Asked> {
  const asked = await ghJSON(
    cwd,
    ['pr', 'checks', String(number), '-R', full],
    'name,state,link',
  );
  if (asked.ok) return asked;
  // "no checks reported" is github saying there are none, not a failure.
  return /no checks/i.test(asked.because) ? { ok: true, value: [] } : asked;
}

export function pullCheck(raw: Record<string, unknown>): PullCheck {
  const link = typeof raw['link'] === 'string' && raw['link'] !== '' ? raw['link'] : null;
  return {
    name: typeof raw['name'] === 'string' ? raw['name'] : 'check',
    state: checkState(typeof raw['state'] === 'string' ? raw['state'] : ''),
    link,
  };
}

function pullComment(raw: Record<string, unknown>): PullComment | null {
  const path = raw['path'];
  const line = raw['line'] ?? raw['original_line'];
  const body = raw['body'];
  if (typeof path !== 'string' || typeof body !== 'string' || typeof line !== 'number') return null;
  const user = (raw['user'] as Record<string, unknown> | null)?.['login'];
  return {
    id: String(raw['id'] ?? `${path}:${String(line)}`),
    path,
    line,
    author: typeof user === 'string' ? user : 'unknown',
    body,
    at: typeof raw['created_at'] === 'string' ? raw['created_at'] : '',
  };
}

/** The review comments on a pull request, through `gh api` so the person's own
 *  login is the one github sees. */
export async function readPullComments(
  cwd: string,
  full: string,
  number: number,
): Promise<{ ok: true; value: readonly PullComment[] } | { ok: false; because: string }> {
  const asked = await ghText(cwd, [
    'api',
    `repos/${full}/pulls/${String(number)}/comments?per_page=100`,
  ]);
  if (!asked.ok) return asked;
  try {
    const rows: unknown = JSON.parse(String(asked.value));
    if (!Array.isArray(rows)) return { ok: false, because: GH_WORDS.unreadable };
    return {
      ok: true,
      value: (rows as Record<string, unknown>[])
        .map(pullComment)
        .filter((one): one is PullComment => one !== null),
    };
  } catch {
    return { ok: false, because: GH_WORDS.unreadable };
  }
}

/** Post a review as a comment on a pull request, speaking as the person whose
 *  terminal `gh` is logged in as. The body is written to a temp file first so
 *  a long review survives gh's argv and needs no shell quoting. The exit code
 *  is what answers: 0 is the comment landed.
 */
export async function ghComment(
  cwd: string,
  full: string,
  number: number,
  body: string,
): Promise<number> {
  return new Promise((resolve) => {
    const dir = tmpdir();
    const file = join(dir, `graphe-review-${String(Date.now())}.md`);
    void writeAtomically(file, body)
      .then(() => {
        const child = spawn(
          'gh',
          ['pr', 'comment', String(number), '-R', full, '--body-file', file],
          { cwd, stdio: ['ignore', 'ignore', 'pipe'] },
        );
        let err = '';
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', (chunk: string) => (err += chunk));
        const timeout = setTimeout(() => child.kill('SIGKILL'), 20000);
        child.on('close', (code) => {
          clearTimeout(timeout);
          void rm(file, { force: true }).catch(() => {});
          resolve(code ?? 1);
        });
        child.on('error', () => {
          clearTimeout(timeout);
          void rm(file, { force: true }).catch(() => {});
          resolve(1);
        });
      })
      .catch(() => resolve(1));
  });
}

/** Open a pull request from a branch and give back its address, speaking as
 *  whoever this computer's `gh` is logged in as. The body goes through a file
 *  so a long summary needs no quoting. */
export async function ghOpenPr(
  cwd: string,
  branch: string,
  title: string,
  body: string,
): Promise<{ url: string } | { because: string }> {
  const file = join(tmpdir(), `graphe-pr-${String(Date.now())}.md`);
  try {
    await writeAtomically(file, body);
  } catch {
    return { because: 'I could not write the description down before sending it.' };
  }
  return new Promise((settle) => {
    const child = spawn(
      'gh',
      ['pr', 'create', '--head', branch, '--title', title, '--body-file', file],
      { cwd, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let out = '';
    let noise = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      noise = `${noise}${chunk}`.slice(-400);
    });
    const timeout = setTimeout(() => child.kill('SIGKILL'), GH_PATIENCE_MS);
    const tidy = (): void => {
      clearTimeout(timeout);
      void rm(file, { force: true }).catch(() => undefined);
    };
    child.on('error', () => {
      tidy();
      settle({ because: GH_WORDS.noTool });
    });
    child.on('close', (code) => {
      tidy();
      const address = out.split('\n').map((line) => line.trim()).filter((line) => line.startsWith('http')).pop();
      if (code === 0 && address !== undefined) {
        settle({ url: address });
        return;
      }
      const said = noise.trim().split('\n').filter((line) => line.trim() !== '').pop();
      settle({ because: said === undefined ? GH_WORDS.refused : said });
    });
  });
}
