/** The Commit press, on real repositories. */

import { execFile, execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { commitEverything, commitWords } from '../src/history/commit';
import type { RunGit } from '../src/history/worktree';

const made: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function repository(): string {
  const folder = mkdtempSync(join(tmpdir(), 'graphe-commit-'));
  made.push(folder);
  git(folder, '-c', 'init.defaultBranch=main', 'init', '-q');
  git(folder, 'config', 'user.name', 'Mira');
  git(folder, 'config', 'user.email', 'mira@example.invalid');
  git(folder, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(folder, 'a.txt'), 'one\n');
  git(folder, 'add', '-A');
  git(folder, 'commit', '-qm', 'first');
  return folder;
}

const run: RunGit = (args, { cwd }) =>
  new Promise((resolve) => {
    execFile('git', args, { cwd, encoding: 'utf8' }, (error, out, err) => {
      if (error === null) resolve({ code: 0, out });
      else resolve({ code: typeof error.code === 'number' ? error.code : 1, out: '', err: `${out}${err}` });
    });
  });

describe('committing everything', () => {
  it('commits changed, new and deleted files on the branch, in their name', async () => {
    const folder = repository();
    writeFileSync(join(folder, 'b.txt'), 'new\n');
    rmSync(join(folder, 'a.txt'));
    expect(await commitEverything(run, folder, '  feat: swap a for b  ')).toEqual({ ok: true });
    expect(git(folder, 'log', '-1', '--format=%s|%an')).toBe('feat: swap a for b|Mira');
    expect(git(folder, 'show', '--name-status', '--format=', 'HEAD').split('\n').sort()).toEqual(['A\tb.txt', 'D\ta.txt']);
    expect(git(folder, 'symbolic-ref', '--short', 'HEAD')).toBe('main');
    expect(git(folder, 'status', '--porcelain')).toBe('');
  });

  it('leaves files that hold keys out of it', async () => {
    const folder = repository();
    writeFileSync(join(folder, '.env'), 'KEY=1\n');
    writeFileSync(join(folder, 'a.txt'), 'two\n');
    expect(await commitEverything(run, folder, 'fix: a')).toEqual({ ok: true });
    expect(git(folder, 'ls-files')).toBe('a.txt');
  });

  it('says so when there is nothing to commit, and makes no empty commit', async () => {
    const folder = repository();
    const was = git(folder, 'rev-parse', 'HEAD');
    writeFileSync(join(folder, '.env'), 'KEY=1\n');
    expect(await commitEverything(run, folder, 'x')).toEqual({ ok: false, because: commitWords.nothing });
    expect(git(folder, 'rev-parse', 'HEAD')).toBe(was);
  });

  it('will not commit without a message', async () => {
    const folder = repository();
    writeFileSync(join(folder, 'a.txt'), 'two\n');
    expect(await commitEverything(run, folder, '  ')).toEqual({ ok: false, because: commitWords.noMessage });
  });

  it('runs their hooks, and carries what a refusing one said', async () => {
    const folder = repository();
    const hook = join(folder, '.git', 'hooks', 'pre-commit');
    writeFileSync(hook, '#!/bin/sh\necho "lint: a.txt is wrong" >&2\nexit 1\n');
    chmodSync(hook, 0o755);
    writeFileSync(join(folder, 'a.txt'), 'two\n');
    const answer = await commitEverything(run, folder, 'fix: a');
    expect(answer).toMatchObject({ ok: false, because: commitWords.refused });
    expect(answer.ok ? '' : answer.details).toContain('lint: a.txt is wrong');
  });

  it('refuses in the middle of a conflict rather than committing the markers', async () => {
    const folder = repository();
    git(folder, 'checkout', '-qb', 'other');
    writeFileSync(join(folder, 'a.txt'), 'theirs\n');
    git(folder, 'commit', '-qam', 'theirs');
    git(folder, 'checkout', '-q', 'main');
    writeFileSync(join(folder, 'a.txt'), 'ours\n');
    git(folder, 'commit', '-qam', 'ours');
    expect((await run(['merge', 'other'], { cwd: folder })).code).not.toBe(0);
    expect(await commitEverything(run, folder, 'x')).toEqual({ ok: false, because: commitWords.clash });
  });

  it('names the missing setting when git does not know who they are', async () => {
    const folder = repository();
    git(folder, 'config', '--unset', 'user.name');
    git(folder, 'config', '--unset', 'user.email');
    git(folder, 'config', 'user.useConfigOnly', 'true');
    vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
    writeFileSync(join(folder, 'a.txt'), 'two\n');
    expect(await commitEverything(run, folder, 'x')).toMatchObject({ ok: false, because: commitWords.nobody });
  });
});
