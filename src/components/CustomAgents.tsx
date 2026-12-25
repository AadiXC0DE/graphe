import { useState } from 'react';

import type { Preferences } from '../lib/ipc';

type Agents = Preferences['customAgents'];

export const CUSTOM_AGENT_WORDS = {
  name: 'Name',
  command: 'Command',
  example: 'my-agent --acp',
  add: 'Add',
  remove: 'Remove',
} as const;

/** A typed command cut into its words, keeping what is quoted in one piece. */
export function wordsOf(line: string): readonly string[] {
  return [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((one) => one[1] ?? one[2] ?? one[3] ?? '');
}

const lineOf = (one: Agents[number]): string =>
  [one.command, ...one.args].map((word) => (/\s/.test(word) ? `"${word}"` : word)).join(' ');

/** The agents somebody added themselves, by the command that starts them. */
export default function CustomAgents({
  agents,
  onChange,
}: {
  agents: Agents;
  onChange: (next: Agents) => void;
}) {
  const [name, setName] = useState('');
  const [line, setLine] = useState('');
  const [command, ...args] = wordsOf(line);
  const ready = name.trim() !== '' && command !== undefined && !agents.some((one) => one.name === name.trim());

  return (
    <div className="ownagents">
      {agents.length === 0 ? null : (
        <ul className="ownagents__list">
          {agents.map((one) => (
            <li key={one.name}>
              <span className="settings__name">{one.name}</span>
              <code>{lineOf(one)}</code>
              <button
                type="button"
                className="settings__folderdo"
                aria-label={`${CUSTOM_AGENT_WORDS.remove} ${one.name}`}
                onClick={() => onChange(agents.filter((other) => other.name !== one.name))}
              >
                {CUSTOM_AGENT_WORDS.remove}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="ownagents__add"
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready || command === undefined) return;
          onChange([...agents, { name: name.trim(), command, args }]);
          setName('');
          setLine('');
        }}
      >
        <input
          className="settings__field"
          aria-label={CUSTOM_AGENT_WORDS.name}
          placeholder={CUSTOM_AGENT_WORDS.name}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <input
          className="settings__field ownagents__line"
          aria-label={CUSTOM_AGENT_WORDS.command}
          placeholder={CUSTOM_AGENT_WORDS.example}
          spellCheck={false}
          value={line}
          onChange={(event) => setLine(event.target.value)}
        />
        <button type="submit" className="settings__system" disabled={!ready}>
          {CUSTOM_AGENT_WORDS.add}
        </button>
      </form>
    </div>
  );
}
