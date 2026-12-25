# Contributing

Issues and pull requests are welcome. For anything larger than a fix, open an issue first so we agree on the
shape before you write it.

## Set up

Node 24 (`.nvmrc`) and git.

```bash
npm install
npm run dev      # the interface with sample data, at localhost:5273
npm run app      # the desktop app, with the interface reloading as you edit
```

`localhost:5273/?gallery` draws every component in both themes.

## Before a pull request

```bash
npm run typecheck && npm test
npm run lint
npm run copy:check
npm run test:electron   # the built app in a real window, when you touched electron/
```

CI runs the same on Linux, macOS and Windows. New behaviour needs a test. A change to the guard needs an
adversarial one: assume the model is confused or being manipulated, and write the case that catches it.

## Layout

```
electron/
  ipc/        what the window can ask for, one file per area
  shell/      the window, projects, conversations, worktrees, background work
  services/   terminals, tokens, the agents that answer
src/
  platform/   everything that differs between macOS, Windows and Linux
  agent/pi/   the built-in agent, and the only place that imports pi
  agent/acp/  Claude Code, Codex and the rest, over the Agent Client Protocol
  agent/guard/    decides what may run
  agent/sandbox/  holds commands inside the project, on macOS and Linux
  history/    git
  work/       the rules behind each feature, with no window and no disk
  components/ the interface
site/         usegraphe.com
```

Two rules keep this workable. Only `src/agent/pi/` imports pi, so an upgrade breaks one folder. And finding a
program, a path or a process goes through `src/platform/`, so it works on all three systems.

## Words

Name the operation. Branch, commit, worktree and pull request are what the thing is, so the button says so.
A button is one to three words. No explanation under a word the reader already owns. Copy carries no em
dashes, and `copy:check` enforces that.

## Looks

Use the tokens in `src/styles/tokens.css`. Text meets WCAG AA in both themes, focus is always visible, and
anything seen a hundred times a day does not animate. Look at your change before you send it.

## Safety

Confirmations for destructive operations, secrets and deploys stay per action. A change that adds a way to
approve them all in advance will be declined. [SECURITY.md](SECURITY.md) explains why.

## Commits

A plain sentence about why. No generated trailers.
