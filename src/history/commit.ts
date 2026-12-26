/** A real commit, on the branch somebody is on, in their name. */

import { excludePathspecs } from './repo';
import type { RunGit } from './worktree';

export type Committed = { ok: true } | { ok: false; because: string; details?: string };

export const commitWords = {
  noMessage: 'It needs a message.',
  clash: 'Some files still have a merge conflict in them. Settle those first.',
  nothing: 'There is nothing to commit. Files that hold keys or passwords are left out.',
  nobody:
    'Git does not know your name yet. Set `git config --global user.name` and `user.email`, then commit again.',
  refused: 'Git would not take it. A hook in this project may have said no.',
} as const;

/** Only the end of what git or a hook printed, which is where the reason is. */
function tail(said: string | undefined): { details?: string } {
  const text = (said ?? '').trim();
  return text === '' ? {} : { details: text.slice(-4000) };
}

/**
 * Stage every change in the folder and commit it.
 *
 * Their identity, their hooks and their signing all apply, because the result
 * is theirs. Files that hold credentials are left out of it, the same ones a
 * saved version leaves out.
 */
export async function commitEverything(run: RunGit, folder: string, message: string): Promise<Committed> {
  const text = message.trim();
  if (text === '') return { ok: false, because: commitWords.noMessage };
  const at = { cwd: folder };

  const unmerged = await run(['diff', '--name-only', '--diff-filter=U'], at);
  if ((unmerged.out ?? '').trim() !== '') return { ok: false, because: commitWords.clash };

  const added = await run(['add', '--all', '--', '.', ...excludePathspecs()], at);
  if (added.code !== 0) return { ok: false, because: commitWords.refused, ...tail(added.err) };

  const staged = await run(['diff', '--cached', '--quiet'], at);
  if (staged.code === 0) return { ok: false, because: commitWords.nothing };

  const made = await run(['commit', '--message', text], at);
  if (made.code === 0) return { ok: true };
  const said = `${made.out ?? ''}\n${made.err ?? ''}`;
  const nobody = /tell me who you are|auto-detect email|empty ident/i.test(said);
  return { ok: false, because: nobody ? commitWords.nobody : commitWords.refused, ...tail(said) };
}
