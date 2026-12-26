import { useEffect, useRef, useState } from 'react';
import './Commit.css';

const SAYS = {
  commit: 'Commit',
  committing: 'Committing…',
  message: 'Commit message',
} as const;

type Props = {
  /** What changed, for the message it starts from. */
  files: readonly string[];
  /** The button's own class, so it sits in whichever row it is in. */
  className: string;
  label?: string;
  title?: string;
  busy: boolean;
  /** Resolves true once it is committed. False keeps the message to try again. */
  onCommit: (message: string) => Promise<boolean>;
};

/** One press for the message, one to commit it. */
export default function Commit({ files, className, label, title, busy, onCommit }: Props) {
  const [message, setMessage] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const writing = message !== null;

  useEffect(() => {
    if (writing) box.current?.select();
  }, [writing]);

  const start = async (): Promise<void> => {
    const [{ titleFor }, { commitSubject }] = await Promise.all([
      import('../history/titles'),
      import('../lib/conventional'),
    ]);
    setMessage(commitSubject(titleFor({ files, boundary: 'user-asked' })));
  };

  if (message === null) {
    return (
      <button type="button" className={className} onClick={() => void start()} disabled={busy} title={title} aria-label={label}>
        {SAYS.commit}
      </button>
    );
  }

  return (
    <form
      className="commit"
      onSubmit={(event) => {
        event.preventDefault();
        if (working || message.trim() === '') return;
        setWorking(true);
        void onCommit(message)
          .then((done) => {
            if (done) setMessage(null);
          })
          .finally(() => setWorking(false));
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || working) return;
        event.stopPropagation();
        setMessage(null);
      }}
    >
      <input
        ref={box}
        className="commit__message"
        value={message}
        onChange={(event) => setMessage(event.target.value)}
        aria-label={SAYS.message}
        placeholder={SAYS.message}
        disabled={working}
        autoFocus
      />
      <button type="submit" className="gitband__commit" disabled={busy || working || message.trim() === ''} title={title}>
        {working ? SAYS.committing : SAYS.commit}
      </button>
    </form>
  );
}
