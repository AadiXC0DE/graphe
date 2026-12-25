/** Two things node-pty leaves undone when it closes a Windows terminal by its
 *  handle. Both reach inside it, and do nothing if it is ever built differently. */

type Insides = {
  _agent?: {
    _$onProcessExit?: (code: number) => void;
    _conoutSocketWorker?: { dispose?: () => void };
  };
};

const insideOf = (pty: unknown): NonNullable<Insides['_agent']> | undefined => (pty as Insides)._agent;

/** Close the thread that reads its output, which waits for one more line from a
 *  shell that has none to give. It reads what is left first. */
export function stopReading(pty: unknown): void {
  if (process.platform !== 'win32') return;
  insideOf(pty)?._conoutSocketWorker?.dispose?.();
}

/** Say the shell has ended when it has, rather than when the last thing it left
 *  in the background has. */
export function endWithItsShell(pty: unknown): void {
  if (process.platform !== 'win32') return;
  const agent = insideOf(pty);
  const theirs = agent?._$onProcessExit;
  if (agent === undefined || theirs === undefined) return;
  agent._$onProcessExit = (code) => {
    theirs.call(agent, code);
    stopReading(pty);
  };
}
