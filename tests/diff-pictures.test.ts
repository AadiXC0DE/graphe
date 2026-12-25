import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { pictureSides } from '../src/history/pictures';
import { openRecord } from '../src/agent/pi/agent-record';
import { parseDiff } from '../src/diff/hunks';
import { picturesIn } from '../src/diff/pictures';

const folder = mkdtempSync(join(tmpdir(), 'graphe-pictures-'));
afterAll(() => rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));

const git = (...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@example.invalid', ...args], { cwd: folder, encoding: 'utf8' });
const OLD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1]);
const NEW = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 2]);
const drawn = (bytes: Buffer): string => `data:image/png;base64,${bytes.toString('base64')}`;

describe('a picture that changed', () => {
  it('gives both versions, the new one from disk before it is committed', async () => {
    git('init', '-q');
    writeFileSync(join(folder, 'logo.png'), OLD);
    git('add', '-A');
    git('commit', '-qm', 'first');
    writeFileSync(join(folder, 'logo.png'), NEW);

    const [file] = parseDiff(git('diff', 'HEAD'));
    const names = file === undefined ? null : picturesIn(file);
    expect(names).not.toBeNull();
    expect(await pictureSides(folder, names!)).toEqual({ before: drawn(OLD), after: drawn(NEW) });

    git('add', '-A');
    git('commit', '-qm', 'second');
    const [added] = parseDiff(git('show', '--format=', 'HEAD~1'));
    expect(picturesIn(added!)?.before).toBeNull();
    expect((await pictureSides(folder, names!)).after).toBe(drawn(NEW));
  });

  it('asks for nothing that is not a picture, and answers nothing it cannot find', async () => {
    expect(picturesIn({ path: 'a.zip', binary: true, header: 'index abc1234..def5678\n' })).toBeNull();
    const asked = { path: '../logo.png', before: 'abc1234', after: '--help' };
    expect(await pictureSides(folder, asked)).toEqual({ before: null, after: null });
  });
});

describe('a conversation nothing has been said in', () => {
  it('belongs to its project rather than to the folder the app runs in', async () => {
    const record = await openRecord(
      { projectRoot: folder, sessionPath: join(folder, 'not-written-yet.jsonl'), sessionDir: folder },
      'claude-code',
      () => undefined,
    );
    expect((record as unknown as { manager: { getCwd(): string } }).manager.getCwd()).toBe(folder);
  });
});
